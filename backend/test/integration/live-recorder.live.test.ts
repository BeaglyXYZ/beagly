import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Ctx, createCtx } from "../../src/data/context.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { MEGAFILTER, type MfResponse } from "../../src/data/discover.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { TOKEN_INFO } from "../../src/data/ohlcv.ts";
import { MAJOR_TOKENS } from "../../src/data/venues.ts";
import { loadLiveCards, registerPool, TOP_HOLDERS, tick } from "../../src/live/recorder.ts";
import { cardDueAt, LIVE } from "../../src/live/schedule.ts";
import {
  buildAt24h,
  type TokenInfoBody,
  type TopHoldersBody,
  tokenInfoFields,
  topHoldersSummary,
} from "../../src/live/snapshot.ts";
import { filterMessage, parseNewTokenEvent, subscribeMessage } from "../../src/live/sources.ts";

// The live recorder against the real API, in a throwaway schema: one PumpSwap pool that turned
// 24 hours old within the last hour is read at its real T0+24h (≤ 10 calls), and the WebSocket is
// opened for up to 30 s. Needs COINGECKO_API_KEY and local Postgres (backend/.env or
// BEAGLY_ENV_FILE); skipped with the reason otherwise.
const schema = "live_it_live";
const H = 3600;
const D = 24 * H;
let sql: Sql | null = null;
let ctx: Ctx;
let skip: string | false = false;
let apiKey = "";
let wsUrl = "";

before(async () => {
  try {
    const { env } = await import("../../src/env.ts");
    if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    apiKey = env.COINGECKO_API_KEY;
    wsUrl = env.COINGECKO_WS_URL;
    sql = openDb(env.DATABASE_URL, schema);
    await dropSchema(sql, schema);
    await migrate(sql, schema);
    ctx = await createCtx({
      sql,
      apiKey: env.COINGECKO_API_KEY,
      baseUrl: env.COINGECKO_BASE_URL,
      rpm: 30,
      concurrency: 2,
      maxCallsTotal: 12,
      log: () => {},
    });
  } catch (e) {
    skip = `no key or no Postgres (${(e as Error).message.split("\n")[0]})`;
  }
});
after(async () => {
  if (sql) {
    await dropSchema(sql, schema);
    await sql.end();
  }
});

test("a real pool read at its T0+24h: snapshot, then the card if its last candle has closed", async (t) => {
  if (skip) return t.skip(skip);
  const db = sql as Sql;
  const now = Math.floor(Date.now() / 1000);
  // Pools 24–25 h old, newest first: their T0+24h is within the last hour.
  const r = await ctx.cg.request<MfResponse>({
    task: "live_test",
    endpoint: MEGAFILTER,
    query: {
      networks: "solana",
      dexes: "pumpswap",
      pool_created_hour_min: 24,
      pool_created_hour_max: 25,
      sort: "pool_created_at_desc",
      include: "base_token,quote_token,dex",
      page: 1,
    },
  });
  assert.equal(r.status, 200);
  const cands = (r.data?.data ?? [])
    .map((p) => ({
      pool: p.attributes.address,
      token: p.relationships.base_token.data.id.replace(/^solana_/, ""),
      t0: Math.floor(Date.parse(p.attributes.pool_created_at) / 1000),
      vol: Number(p.attributes.volume_usd?.h24 ?? 0),
    }))
    .filter((p) => !MAJOR_TOKENS.has(p.token) && now >= p.t0 + D && now <= p.t0 + D + LIVE.lagS)
    .sort((a, b) => b.vol - a.vol);
  t.diagnostic(`megafilter: ${r.data?.data?.length ?? 0} pools, ${cands.length} inside the window`);
  if (!cands.length) return t.skip("no PumpSwap pool turned 24 h old in the last hour");
  const c = cands[0] as (typeof cands)[number];
  const registered = await registerPool(
    ctx,
    {
      pool_address: c.pool,
      token_address: c.token,
      token_name: null,
      token_symbol: null,
      dex: null, // as from the WebSocket: pool info is read
      t0: c.t0,
      origin: "ws",
      event_type: "dex_new",
      from_pool: null,
      source_endpoint: "wss:OnchainNewToken",
    },
    now,
  );
  assert.ok(registered);
  const r1 = await tick(ctx, { now });
  t.diagnostic(`T0+24h tick: ${JSON.stringify(r1)}`);
  const [p] = await db`SELECT stage, stage_reason, last_error FROM live_pools`;
  t.diagnostic(`stage after T0+24h: ${p?.stage} ${p?.stage_reason ?? ""} ${p?.last_error ?? ""}`);
  assert.ok(["recorded_24h", "not_qualifying", "waiting_24h"].includes(p?.stage as string));
  if (p?.stage === "recorded_24h") {
    const [s] = await db`SELECT at24h, at24h_sources FROM live_snapshots`;
    t.diagnostic(`at24h: ${JSON.stringify(s?.at24h)}`);
    for (const src of s?.at24h_sources ?? []) {
      assert.ok(src.fetched_at >= c.t0 + D && src.fetched_at <= c.t0 + D + LIVE.lagS);
      assert.ok(src.as_of === null || src.as_of <= c.t0 + D + LIVE.lagS);
    }
    const later = Math.floor(Date.now() / 1000);
    if (later >= cardDueAt(c.t0)) {
      const r2 = await tick(ctx, { now: later });
      t.diagnostic(`card tick: ${JSON.stringify(r2)}`);
      const cards = await loadLiveCards(ctx);
      if (cards.length) {
        const text = JSON.stringify(cards[0]?.features);
        assert.ok(!text.includes(c.pool) && !text.includes(c.token));
      }
    } else
      t.diagnostic(
        `card not due yet (last card candle closes at ${new Date(cardDueAt(c.t0) * 1000).toISOString()})`,
      );
  }
  if (p?.stage !== "recorded_24h") {
    // The pool was dropped before token info: read token info and top holders once anyway, to check
    // the live response shape against the parser, still inside the T0+24h window.
    const [ti, th] = await Promise.all([
      ctx.cg.request<TokenInfoBody>({
        task: "live_test",
        endpoint: TOKEN_INFO,
        params: { token: c.token },
      }),
      ctx.cg.request<TopHoldersBody>({
        task: "live_test",
        endpoint: TOP_HOLDERS,
        params: { token: c.token },
        query: { holders: 40 },
      }),
    ]);
    assert.equal(ti.status, 200);
    assert.equal(th.status, 200);
    const secs = (d: Date) => Math.floor(d.getTime() / 1000);
    const b = buildAt24h(
      c.t0,
      LIVE.lagS,
      { body: ti.data, endpoint: ti.path, fetchedAt: secs(ti.fetchedAt) },
      { body: th.data, endpoint: th.path, fetchedAt: secs(th.fetchedAt) },
    );
    t.diagnostic(`token info fields: ${JSON.stringify(tokenInfoFields(ti.data))}`);
    t.diagnostic(`top holders: ${JSON.stringify(topHoldersSummary(th.data))}`);
    t.diagnostic(
      `at24h: ${JSON.stringify(b.at24h)} from ${b.sources.map((x) => x.part).join(",")}`,
    );
    assert.ok(
      b.sources.some((x) => x.part === "token_info"),
      "security fields read on time",
    );
  }
  const calls = await db`SELECT task, status, path FROM api_calls ORDER BY id`;
  t.diagnostic(`calls: ${calls.map((x) => `${x.task}:${x.status}`).join(", ")}`);
  assert.ok(calls.length <= 12);
  assert.ok(calls.every((x) => !(x.path as string).includes(apiKey)));
});

test("WebSocket OnchainNewToken: subscribed, filter accepted (≤ 30 s)", async (t) => {
  if (skip) return t.skip(skip);
  const u = new URL(wsUrl);
  u.searchParams.set("x_cg_pro_api_key", apiKey);
  const seen: string[] = [];
  let pools = 0;
  await new Promise<void>((resolve) => {
    const ws = new WebSocket(u.toString());
    const done = () => {
      clearTimeout(timer);
      ws.close();
      resolve();
    };
    const timer = setTimeout(done, 30_000);
    ws.onopen = () => ws.send(subscribeMessage());
    ws.onmessage = (e) => {
      const text = String(e.data);
      if (!text.includes('"c":"G4"'))
        seen.push(text.split(apiKey).join("[redacted]").slice(0, 160));
      if (text.includes('"confirm_subscription"')) ws.send(filterMessage());
      if (parseNewTokenEvent(text)) pools++;
      if (pools >= 2) done();
    };
    ws.onerror = () => done();
  });
  t.diagnostic(`control messages: ${JSON.stringify(seen)}`);
  t.diagnostic(`dex_new / launchpad_graduated events parsed: ${pools}`);
  assert.ok(
    seen.some((m) => m.includes("confirm_subscription")),
    "subscription confirmed",
  );
  assert.ok(
    seen.some((m) => m.includes('"code":2000')),
    "filter accepted",
  );
});
