import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildCards } from "../../src/data/build.ts";
import { type Ctx, createCtx } from "../../src/data/context.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { discover } from "../../src/data/discover.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { screen } from "../../src/data/ohlcv.ts";
import { env } from "../../src/env.ts";

// Small live run against CoinGecko (≈ 4 calls) and local Postgres, in a throwaway schema.
// Needs COINGECKO_API_KEY and DATABASE_URL (backend/.env or BEAGLY_ENV_FILE).
const schema = "dataset_it_live";
let sql: Sql;
let ctx: Ctx;
const logs: string[] = [];

before(async () => {
  sql = openDb(env.DATABASE_URL ?? "", schema);
  await dropSchema(sql, schema);
  await migrate(sql, schema);
  ctx = await createCtx({
    sql,
    apiKey: env.COINGECKO_API_KEY,
    baseUrl: env.COINGECKO_BASE_URL,
    rpm: env.COINGECKO_RPM,
    maxCallsTotal: 20,
    log: (m) => logs.push(m),
  });
});
after(async () => {
  await dropSchema(sql, schema);
  await sql.end();
});

test("discover, screen and build against the live API, every call recorded", async () => {
  const kept = await discover(ctx, {
    dex: "pumpswap",
    windows: 1,
    perWindow: 3,
    seed: "it-live",
    minAgeDays: 35,
    maxAgeDays: 50,
  });
  assert.ok(kept >= 1, "megafilter returned pools in the window");
  const screened = await screen(ctx, { limit: 3 });
  assert.equal(screened, kept);
  const pools = await sql`SELECT source_endpoint, fetched_at, now_snapshot FROM pools`;
  for (const p of pools) {
    assert.match(p.source_endpoint as string, /^\/onchain\/pools\/megafilter\?/);
    assert.ok(p.fetched_at instanceof Date);
  }
  const candles = await sql`SELECT DISTINCT source_endpoint FROM ohlcv_hourly`;
  for (const c of candles)
    assert.match(c.source_endpoint as string, /\/ohlcv\/hour\?before_timestamp=/);
  const r = await buildCards({ sql, log: (m) => logs.push(m) });
  assert.equal(r.built + r.skipped, kept);
  const calls = await sql`SELECT task, status, credits, path FROM api_calls`;
  assert.equal(calls.length, ctx.cg.callsSent);
  assert.ok(calls.every((c) => c.status === 200 && c.credits === 1));
  assert.ok(calls.every((c) => !(c.path as string).includes(env.COINGECKO_API_KEY)));
});

test("re-running discovery and screening makes no new calls", async (t) => {
  const before = ctx.cg.callsSent;
  await screen(ctx, { limit: 3 });
  const [n] = await sql`SELECT count(*)::int AS n FROM discovery_pages`;
  assert.equal(n?.n, 1);
  assert.equal(ctx.cg.callsSent, before);
  // A fresh build over the same rows changes nothing in the counts.
  const [c1] = await sql`SELECT count(*)::int AS n FROM cards`;
  await buildCards({ sql, log: () => {} });
  const [c2] = await sql`SELECT count(*)::int AS n FROM cards`;
  assert.equal(c1?.n, c2?.n);
  t.diagnostic(`CoinGecko calls in this file: ${ctx.cg.callsSent}`);
});
