import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addressBytes, cardMetaHash, leafHash, rootFromProof } from "@beagly/shared";
import type { Address } from "@solana/kit";
import { buildCards } from "../../src/data/build.ts";
import { type Ctx, createCtx } from "../../src/data/context.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { discover } from "../../src/data/discover.ts";
import { assertNoLeak, sha256Hex } from "../../src/data/features.ts";
import { enrichLiquidity, loadLiquidity } from "../../src/data/liquidity.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { screen } from "../../src/data/ohlcv.ts";
import { DEFAULT_RULE, R6_V1, R7_V1 } from "../../src/data/rules.ts";
import { createCardSet, leafSalt } from "../../src/data/sets.ts";
import { enrichTrades } from "../../src/data/trades.ts";
import { env } from "../../src/env.ts";

// The whole pipeline for 5 pools, live, in a fresh schema: megafilter discovery → hourly OHLCV →
// cards + R7/R6 labels → first-24h trades + LP removes → rebuilt cards → a card set with a Merkle
// root whose every proof verifies with @beagly/shared. Needs backend/.env (or BEAGLY_ENV_FILE).
const schema = "dataset_e2e";
const N = 5;
let sql: Sql;
let ctx: Ctx;
const log = (m: string) => console.log(`  ${m}`);

before(async () => {
  assert.ok(env.DATABASE_URL, "DATABASE_URL");
  assert.ok(env.SALT_MASTER_KEY, "SALT_MASTER_KEY");
  sql = openDb(env.DATABASE_URL, schema);
  await dropSchema(sql, schema);
  await migrate(sql, schema);
  ctx = await createCtx({
    sql,
    apiKey: env.COINGECKO_API_KEY,
    baseUrl: env.COINGECKO_BASE_URL,
    rpm: env.COINGECKO_RPM,
    maxCallsTotal: 150,
    log,
  });
});
after(async () => {
  await dropSchema(sql, schema);
  await sql.end();
});

test(`pipeline: ${N} pools from discovery to a card set with a valid Merkle root`, async (t) => {
  // 1-3. Discover PumpSwap windows 33-60 days old, screen and label until N qualify.
  let chosen: string[] = [];
  for (let i = 0; i < 6 && chosen.length < N; i++) {
    await discover(ctx, {
      dex: "pumpswap",
      windows: 1,
      perWindow: 4,
      seed: "e2e",
      minAgeDays: 33,
      maxAgeDays: 60,
    });
    await screen(ctx, { limit: 50 });
    await buildCards(ctx);
    chosen = (
      await sql`SELECT pool_address FROM cards WHERE qualifies ORDER BY pool_address LIMIT ${N}`
    ).map((r) => r.pool_address as string);
  }
  assert.equal(chosen.length, N, `found ${N} qualifying pools`);

  // 4. Enrich exactly those pools and rebuild their cards.
  await enrichTrades(ctx, { limit: N, only: chosen });
  await enrichLiquidity(ctx, { limit: N, maxPages: 4, only: chosen });
  await buildCards(ctx, { loadLiquidity });

  const cards = await sql`
    SELECT c.*, p.pool_name, p.base_symbol, p.quote_symbol, p.quote_token, p.now_snapshot
    FROM cards c JOIN pools p USING (pool_address) WHERE c.pool_address IN ${sql(chosen)}`;
  assert.equal(cards.length, N);
  for (const c of cards) {
    assert.equal(c.qualifies, true);
    assert.ok(c.volume_24h_usd >= 10_000 && c.active_hours >= 12);
    assert.equal(c.has_trades, true, "trades features present");
    assert.equal(sha256Hex(c.snapshot_json as string), c.snapshot_sha256);
    assertNoLeak(c.features, {
      strings: [
        c.pool_address,
        c.base_token,
        c.quote_token,
        c.pool_name,
        c.base_symbol,
        c.quote_symbol,
      ],
      numbers: [
        Number(c.t0),
        ...Object.values(c.now_snapshot as Record<string, number>).filter(
          (x) => typeof x === "number",
        ),
      ],
    });
    const parts = (c.sources as { part: string; endpoint: string }[]).map((s) => s.part);
    assert.ok(parts.includes("price,volume,chart") && parts.includes("trades"));
  }

  // Labels for both rule versions, recomputable from the stored metrics.
  const outs = await sql`SELECT * FROM outcomes WHERE pool_address IN ${sql(chosen)}`;
  assert.equal(outs.length, 2 * N);
  for (const o of outs) {
    const rule = o.rule_version === R7_V1.version ? R7_V1 : R6_V1;
    const dv = o.daily_volumes as number[];
    assert.equal(dv.length, rule.deadDays);
    const rug = o.ratio < rule.priceFloor || dv.every((v) => v < rule.minDailyVolumeUsd);
    assert.equal(o.label, rug ? "RUG" : "RUN");
  }

  // 5. A card set over exactly these cards, at their natural ratio.
  // Sets use DEFAULT_RULE (R6v1, 7 days).
  const nRug = outs.filter(
    (o) => o.rule_version === DEFAULT_RULE.version && o.label === "RUG",
  ).length;
  const set = await createCardSet(ctx, {
    kind: "practice",
    size: N,
    rugShare: nRug / N,
    seed: "e2e",
    saltKeyHex: env.SALT_MASTER_KEY as string,
    only: chosen,
  });
  assert.equal(set.size, N);
  assert.equal(set.depth, 3);
  const leaves = await sql`
    SELECT l.*, c.base_token FROM card_set_leaves l JOIN cards c USING (pool_address)
    WHERE set_id = ${set.setId} ORDER BY leaf_index`;
  assert.equal(leaves.length, N);
  for (const l of leaves) {
    const meta = cardMetaHash(
      addressBytes(l.base_token as Address),
      addressBytes(l.pool_address as Address),
      Buffer.from(l.snapshot_sha256 as string, "hex"),
      DEFAULT_RULE.code,
    );
    const salt = leafSalt(env.SALT_MASTER_KEY as string, set.setId, l.leaf_index as number);
    const leaf = leafHash(set.setId, l.leaf_index as number, l.outcome as 0 | 1, meta, salt);
    assert.equal(Buffer.from(leaf).toString("hex"), l.leaf_hash);
    const root = rootFromProof(
      leaf,
      l.leaf_index as number,
      (l.proof as string[]).map((p) => Buffer.from(p, "hex")),
    );
    assert.equal(Buffer.from(root).toString("hex"), set.root);
  }

  // Cards in a set are frozen: changing their inputs and rebuilding leaves the committed bytes.
  await sql`UPDATE trades_24h_features SET features = jsonb_set(features, '{buys}', '0')
            WHERE pool_address IN ${sql(chosen)}`;
  await buildCards(ctx, { loadLiquidity });
  const after = await sql`
    SELECT c.snapshot_sha256 = l.snapshot_sha256 AS same FROM cards c
    JOIN card_set_leaves l USING (pool_address) WHERE l.set_id = ${set.setId}`;
  assert.equal(after.length, N);
  assert.ok(after.every((r) => r.same === true));

  // Every request, retries included, is in the ledger.
  const calls = await sql`SELECT status, credits FROM api_calls`;
  assert.equal(calls.length, ctx.cg.callsSent);
  t.diagnostic(`root ${set.root}; ${nRug} RUG / ${N - nRug} RUN; CoinGecko calls: ${calls.length}`);
});
