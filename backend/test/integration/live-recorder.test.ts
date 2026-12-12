import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type CallRecord, CoinGeckoClient } from "../../src/coingecko/client.ts";
import type { Ctx } from "../../src/data/context.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { applyRule, type Candle, R6_V1, R7_V1 } from "../../src/data/rules.ts";
import { createCardSet } from "../../src/data/sets.ts";
import { loadLiveCards, registerPool, tick } from "../../src/live/recorder.ts";
import { cardDueAt, LIVE } from "../../src/live/schedule.ts";
import type { NewPool } from "../../src/live/sources.ts";
import { fixture } from "../fixtures.ts";

// The live recorder end to end against local Postgres, in a throwaway schema, with CoinGecko
// replaced by recorded responses (no key, no network). The clock is simulated: the test walks one
// pool from its birth through T0+24h, the card, and the 7- and 30-day settles, restarting the
// worker (new connection, new client) in the middle.
const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const schema = "live_it_mock";
const H = 3600;
const D = 24 * H;
const T0 = Date.parse("2026-10-14T04:36:59Z") / 1000; // CRAIC's recorded series
const SERIES = (fixture("ohlcv_hour_craic_T30d.json").data.attributes.ohlcv_list as Candle[])
  .slice()
  .sort((a, b) => a[0] - b[0]);
const TOKEN = "AVxETM6mCa5S5NFpNZrjJRLDUwtoATDvG2EQB6Q9pump";

interface MockPool {
  created: number;
  dex: string;
  volScale?: number;
  failInfo?: boolean;
}
const pools = new Map<string, MockPool>();
let nowS = T0;
let sql: Sql;
let skip: string | false = false;
const paths: string[] = [];

const iso = (ts: number) => new Date(ts * 1000).toISOString();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function mockFetch(input: string | URL | Request): Promise<Response> {
  const u = new URL(String(input));
  const p = u.pathname.replace(/^\/api\/v3/, "");
  paths.push(p);
  const q = u.searchParams;
  let m = p.match(/\/pools\/([^/]+)\/ohlcv\/hour$/);
  if (m) {
    const scale = pools.get(m[1] as string)?.volScale ?? 1;
    const before = Number(q.get("before_timestamp"));
    const list = SERIES.filter((c) => c[0] < before)
      .reverse()
      .slice(0, Number(q.get("limit")))
      .map((c) => [c[0], c[1], c[2], c[3], c[4], c[5] * scale]);
    return json({ data: { attributes: { ohlcv_list: list } } });
  }
  m = p.match(/\/pools\/([^/]+)\/trades\/range$/);
  if (m) {
    const from = Number(q.get("from"));
    if (from === T0) return json(fixture("trades_range_craic_p2.json"));
    return json({ data: [], meta: { next_cursor: null } });
  }
  m = p.match(/\/networks\/solana\/pools\/([^/]+)$/);
  if (m) {
    const mp = pools.get(m[1] as string);
    if (!mp) return json({ errors: [{ title: "Not Found" }] }, 404);
    const body = structuredClone(fixture("pool_info_woke.json"));
    body.data.attributes.address = m[1];
    body.data.attributes.pool_created_at = iso(mp.created);
    body.data.relationships.dex.data.id = mp.dex;
    return json(body);
  }
  if (/\/tokens\/[^/]+\/info$/.test(p)) {
    if ([...pools.values()].some((x) => x.failInfo)) return json({ error: "boom" }, 500);
    const body = structuredClone(fixture("token_info_woke.json"));
    body.data.attributes.holders.last_updated = iso(nowS - H);
    return json(body);
  }
  if (/\/top_holders$/.test(p)) {
    const body = structuredClone(fixture("top_holders_woke.json"));
    body.data.attributes.last_updated_at = iso(nowS - 1800);
    return json(body);
  }
  return json({ error: "unmocked" }, 404);
}

function makeCtx(db: Sql): Ctx {
  const runId = `it-${randomUUID().slice(0, 8)}`;
  return {
    sql: db,
    runId,
    log: () => {},
    cg: new CoinGeckoClient({
      apiKey: "mock-key",
      baseUrl: "https://cg.mock/api/v3",
      fetch: mockFetch as typeof fetch,
      now: () => nowS * 1000,
      sleep: async () => {},
      maxAttempts: 2,
      recorder: async (r: CallRecord) => {
        await db`
          INSERT INTO api_calls (run_id, task, endpoint, path, status, ms, credits, attempt, error)
          VALUES (${runId}, ${r.task}, ${r.endpoint}, ${r.path}, ${r.status}, ${r.ms}, ${r.credits},
                  ${r.attempt}, ${r.error})`;
      },
    }),
  };
}

const newPool = (pool: string, t0: number): NewPool => ({
  pool_address: pool,
  token_address: TOKEN,
  token_name: "WOKE",
  token_symbol: "WOKE",
  dex: null,
  t0,
  origin: "ws",
  event_type: "dex_new",
  from_pool: null,
  source_endpoint: "wss:OnchainNewToken",
});
const stage = async (pool: string) =>
  (await sql`SELECT stage, attempts, t0 FROM live_pools WHERE pool_address = ${pool}`)[0];

before(async () => {
  try {
    sql = openDb(url, schema);
    await sql`SELECT 1`;
    await dropSchema(sql, schema);
    await migrate(sql, schema);
  } catch (e) {
    skip = `local Postgres not reachable (${(e as Error).message})`;
  }
});
after(async () => {
  if (!skip) await dropSchema(sql, schema);
  await sql?.end();
});

const MAIN = "9xDJ3Tw1Vt3s81LbhVj6khHJKepJZ4mef5mBZgYLZTj5";

test("one pool from birth to the 30-day settle, with a restart; every step once", async (t) => {
  if (skip) return t.skip(skip);
  pools.set(MAIN, { created: T0, dex: "pumpswap" });
  let ctx = makeCtx(sql);
  nowS = T0 + 60;
  assert.equal(await registerPool(ctx, newPool(MAIN, T0), nowS), true);
  assert.equal(
    await registerPool(ctx, newPool(MAIN, T0), nowS),
    false,
    "registering twice is a no-op",
  );

  nowS = T0 + D - 10; // not due yet
  assert.deepEqual((await tick(ctx, { now: nowS })).done, {});
  assert.equal(ctx.cg.callsSent, 0);

  nowS = T0 + D + 30; // T0+24h: pool info, OHLCV pre-check, token info, top holders
  assert.deepEqual((await tick(ctx, { now: nowS })).done, { recorded_24h: 1 });
  assert.equal(ctx.cg.callsSent, 4);
  assert.equal((await stage(MAIN))?.stage, "recorded_24h");
  const [snap] = await sql`SELECT at24h, at24h_sources, token_info FROM live_snapshots`;
  assert.equal(snap?.at24h.holders_count, 173);
  assert.equal(snap?.at24h.mint_revoked, true);
  assert.equal(snap?.at24h_sources.length, 3);
  assert.equal(snap?.token_info.status, 200);
  assert.match(snap?.token_info.endpoint, /^\/onchain\/networks\/solana\/tokens\/\w+\/info$/);
  // Re-running the same tick does nothing.
  await tick(ctx, { now: nowS });
  assert.equal(ctx.cg.callsSent, 4);

  // Restart: new connection and client; the work continues from Postgres.
  await sql.end();
  sql = openDb(url, schema);
  ctx = makeCtx(sql);
  nowS = cardDueAt(T0);
  assert.deepEqual((await tick(ctx, { now: nowS })).done, { carded: 1 });
  assert.equal(ctx.cg.callsSent, 5); // OHLCV + 4 trade slices
  const live = await loadLiveCards(ctx);
  assert.equal(live.length, 1);
  assert.equal(live[0]?.status, "waiting_for_result");
  const text = JSON.stringify(live[0]?.features);
  for (const s of [MAIN, TOKEN, "WOKE", "2026-"]) assert.ok(!text.includes(s), `card leaks ${s}`);
  const feats = live[0]?.features as { at24h: { holders_count: number } } | undefined;
  assert.equal(feats?.at24h.holders_count, 173);
  const [card] = await sql`SELECT count(*)::int AS n FROM cards`;
  assert.equal(card?.n, 0, "not a card for sets until the answer is settled");

  nowS = T0 + 7 * D + H;
  assert.deepEqual((await tick(ctx, { now: nowS })).done, { settled_R6v1: 1 });
  const want6 = applyRule(R6_V1, SERIES, T0, nowS);
  const [o6] = await sql`SELECT label, p0, ratio FROM live_outcomes WHERE rule_version = 'R6v1'`;
  assert.equal(o6?.label, want6?.label);
  assert.equal(o6?.p0, want6?.p0);
  const [promoted] = await sql`
    SELECT c.origin, c.venue, c.qualifies, o.label FROM cards c
    JOIN outcomes o ON o.pool_address = c.pool_address AND o.rule_version = 'R6v1'`;
  assert.deepEqual(
    { ...promoted },
    { origin: "live", venue: "pumpswap", qualifies: true, label: want6?.label },
  );
  assert.equal((await loadLiveCards(ctx))[0]?.status, "settled");

  nowS = T0 + 30 * D + H;
  assert.deepEqual((await tick(ctx, { now: nowS })).done, { settled_R7v1: 1 });
  const want7 = applyRule(R7_V1, SERIES, T0, nowS);
  const [o7] = await sql`SELECT label FROM outcomes WHERE rule_version = 'R7v1'`;
  assert.equal(o7?.label, want7?.label);
  assert.equal((await stage(MAIN))?.stage, "settled_30d");

  // Nothing left: later ticks make no calls and change nothing.
  const callsBefore = ctx.cg.callsSent;
  await tick(ctx, { now: nowS + 10 * D });
  assert.equal(ctx.cg.callsSent, callsBefore);
  const [n] = await sql`SELECT count(*)::int AS n FROM api_calls WHERE task LIKE 'live%'`;
  assert.equal(n?.n, 11);

  // The promoted card goes through the same card-set and Merkle code as historical cards.
  const set = await createCardSet(
    { sql, log: () => {} },
    {
      kind: "practice",
      size: 1,
      rugShare: want6?.label === "RUG" ? 1 : 0,
      seed: "live-it",
      saltKeyHex: "11".repeat(32),
    },
  );
  assert.equal(set.size, 1);
  assert.match(set.root, /^[0-9a-f]{64}$/);
});

test("a pool whose T0+24h window passed while the worker was down is missed, with no calls", async (t) => {
  if (skip) return t.skip(skip);
  const pool = "7rpATuKNknogh2MXyn53aoe1EPH1HbmkYdPR4JgMBDje";
  pools.set(pool, { created: T0, dex: "pumpswap" });
  const ctx = makeCtx(sql);
  assert.equal(await registerPool(ctx, newPool(pool, T0), T0 + 10), true);
  nowS = T0 + D + LIVE.lagS + 1;
  assert.deepEqual((await tick(ctx, { now: nowS })).done, { missed: 1 });
  assert.equal(ctx.cg.callsSent, 0);
  assert.equal((await stage(pool))?.stage, "missed");
  // Seen for the first time after its window: not stored at all.
  assert.equal(
    await registerPool(ctx, newPool("EJ9RnJALwMXJ7vciLJDiHkN6U21fjq4KdTqgf2K2yQEP", T0), nowS),
    false,
  );
});

test("pre-check, venue and T0 checks spend at most two calls; failures retry then give up", async (t) => {
  if (skip) return t.skip(skip);
  const quiet = "4qJe7s8EtUfS9V4xNfwy158Q8g52woA1B7LEF42VQkvo";
  const orca = "EYndzXcre3nyH1ESkfHpqyUGYYRa41xm4kMsnudPiGkc";
  const moved = "FQhLvVNYGBdT1468hmzLSXPw1QkEe5NbNzNLrzgW4QX3";
  const flaky = "9sEwiwxGW5MdVzSDEZ6YdDSZtnomjt5YG1vJRt5hEHEW";
  const t1 = T0 + 1000;
  pools.set(quiet, { created: t1, dex: "pumpswap", volScale: 0.01 });
  pools.set(orca, { created: t1, dex: "orca" });
  pools.set(moved, { created: t1 - 3 * H, dex: "pumpswap" });
  const ctx = makeCtx(sql);
  for (const p of [quiet, orca, moved]) await registerPool(ctx, newPool(p, t1), t1 + 5);
  nowS = t1 + D + 5;
  const r = await tick(ctx, { now: nowS });
  assert.deepEqual(r.done, { not_qualifying: 1, ignored: 1, rescheduled: 1 });
  assert.equal(ctx.cg.callsSent, 2 + 1 + 1);
  assert.equal(paths.filter((p) => p.endsWith("/info")).length, 1, "only MAIN read token info");
  const m = await stage(moved);
  assert.equal(m?.t0, t1 - 3 * H, "T0 follows pool_created_at");
  assert.equal(m?.stage, "waiting_24h");

  // Token info keeps failing: the attempt is recorded and retried later, not dropped.
  pools.set(flaky, { created: t1, dex: "pumpswap", failInfo: true });
  await registerPool(ctx, newPool(flaky, t1), t1 + 5);
  const before = ctx.cg.callsSent;
  const f = await tick(ctx, { now: nowS });
  assert.equal(f.failed, 1);
  assert.equal((await stage(flaky))?.attempts, 1);
  assert.ok(ctx.cg.callsSent > before);
  const [due] = await sql`SELECT next_due_at FROM live_pools WHERE pool_address = ${flaky}`;
  assert.equal(due?.next_due_at, nowS + LIVE.retryS);
  // Fixed before the window closes: the retry records it.
  pools.set(flaky, { created: t1, dex: "pumpswap" });
  nowS += LIVE.retryS;
  assert.deepEqual((await tick(ctx, { now: nowS })).done, { recorded_24h: 1 });
  assert.equal((await stage(flaky))?.attempts, 0);
});

test("the daily budget stops work before it starts", async (t) => {
  if (skip) return t.skip(skip);
  const pool = "BGCPRTJcSrSRHqDrt1LXVrZXZhDBT1mfxHN1S2MvNeND";
  const t2 = T0 + 5000;
  pools.set(pool, { created: t2, dex: "pumpswap" });
  const ctx = makeCtx(sql);
  await registerPool(ctx, newPool(pool, t2), t2 + 1);
  const [used] = await sql`SELECT count(*)::int AS n FROM api_calls WHERE task LIKE 'live%'`;
  nowS = t2 + D + 1;
  const r = await tick(ctx, { now: nowS, maxCallsPerDay: Number(used?.n) + 3 });
  // This pool's T0+24h read, and the card of the pool recorded in the previous test.
  assert.equal(r.skippedForBudget, 2);
  assert.equal(ctx.cg.callsSent, 0);
  assert.equal((await stage(pool))?.stage, "waiting_24h");
});
