// Step 4, cards and labels: for every screened pool, build the T0+24h card from stored data and
// compute the outcome under each rule version. Pure recomputation from the database: no API calls,
// safe to re-run after any enrichment step. Cards already committed to a card set are frozen: their
// snapshot bytes and labels are what the set's Merkle root commits to.
import type { Ctx } from "./context.ts";
import {
  assertNoLeak,
  buildCard,
  canonicalJson,
  type LiquidityFeatures,
  qualifies,
  sha256Hex,
  type TradeFeatures,
} from "./features.ts";
import { loadSeries, pmap } from "./ohlcv.ts";
import { applyRule, RULES } from "./rules.ts";
import { LAUNCHPADS } from "./venues.ts";

const D = 86400;

export type LiquidityLoader = (
  ctx: Pick<Ctx, "sql">,
  pool: string,
  t0: number,
) => Promise<{ features: LiquidityFeatures; endpoint: string; fetchedAt: Date } | null>;

const noLiquidity: LiquidityLoader = async () => null;

export async function buildCards(
  ctx: Pick<Ctx, "sql" | "log">,
  o: { nowTs?: number; loadLiquidity?: LiquidityLoader } = {},
) {
  const nowTs = o.nowTs ?? Math.floor(Date.now() / 1000);
  const loadLiquidity = o.loadLiquidity ?? noLiquidity;
  const pools = await ctx.sql`
    SELECT p.pool_address, p.dex, p.base_token, p.quote_token, p.pool_name, p.base_symbol,
      p.quote_symbol, p.launch_week, p.now_snapshot,
      extract(epoch FROM p.pool_created_at)::bigint AS t0,
      f.source_endpoint AS ohlcv_endpoint, f.fetched_at AS ohlcv_fetched_at,
      ti.migrated_pool, ti.migrated_at, ti.token AS info_token,
      t.features AS trade_features, t.source_endpoint AS trades_endpoint,
      t.fetched_at AS trades_fetched_at
    FROM pools p
    JOIN ohlcv_fetches f ON f.pool_address = p.pool_address AND f.series_pool = p.pool_address
    LEFT JOIN token_info ti ON ti.token = p.base_token
    LEFT JOIN trades_24h_features t ON t.pool_address = p.pool_address`;
  let built = 0;
  let qualifying = 0;
  let skipped = 0;
  const leaked: string[] = [];
  await pmap([...pools], 8, async (p) => {
    const pool = p.pool_address as string;
    const t0 = Number(p.t0);
    const { merged, migratedPool } = await loadSeries(ctx, pool);
    const launchpad = LAUNCHPADS.has(p.dex as string);
    const graduatedInWindow = !launchpad
      ? null
      : p.info_token
        ? p.migrated_at !== null && Date.parse(p.migrated_at as string) / 1000 < t0 + D
        : null;
    const trades = (p.trade_features ?? null) as TradeFeatures | null;
    const liq = await loadLiquidity(ctx, pool, t0);
    const b = buildCard({
      venue: p.dex as string,
      series: merged,
      t0,
      graduatedInWindow,
      trades,
      liquidity: liq?.features ?? null,
    });
    if (!b) {
      skipped++;
      return;
    }
    const now = (p.now_snapshot ?? {}) as Record<string, unknown>;
    try {
      assertNoLeak(b.card, {
        strings: [
          pool,
          p.base_token,
          p.quote_token,
          p.pool_name,
          p.base_symbol,
          p.quote_symbol,
          migratedPool,
        ].filter((x): x is string => typeof x === "string"),
        numbers: [
          t0,
          b.p0,
          ...Object.values(now).filter((x): x is number => typeof x === "number"),
        ],
      });
    } catch (e) {
      // A card that fails the leak check is never served; one bad card must not stop the build.
      leaked.push(`${pool}: ${(e as Error).message}`);
      await ctx.sql`
        UPDATE cards SET qualifies = false WHERE pool_address = ${pool}
          AND NOT EXISTS (SELECT 1 FROM card_set_leaves l WHERE l.pool_address = cards.pool_address)`;
      return;
    }
    const snapshot = canonicalJson(b.card);
    const sources = [
      { part: "price,volume,chart", endpoint: p.ohlcv_endpoint, fetched_at: p.ohlcv_fetched_at },
      ...(trades
        ? [{ part: "trades", endpoint: p.trades_endpoint, fetched_at: p.trades_fetched_at }]
        : []),
      ...(liq ? [{ part: "liquidity", endpoint: liq.endpoint, fetched_at: liq.fetchedAt }] : []),
    ];
    const q = qualifies(b.card);
    const computedAt = new Date();
    await ctx.sql.begin(async (tx) => {
      await tx`
        INSERT INTO cards (pool_address, base_token, venue, t0, launch_week, qualifies,
          volume_24h_usd, active_hours, has_trades, has_liquidity, features, snapshot_json,
          snapshot_sha256, sources, computed_at)
        VALUES (${pool}, ${p.base_token}, ${p.dex}, ${t0}, ${p.launch_week}, ${q},
          ${b.card.volume.volume_usd}, ${b.card.volume.active_hours}, ${trades !== null},
          ${liq !== null}, ${tx.json(b.card as never)}, ${snapshot}, ${sha256Hex(snapshot)},
          ${tx.json(sources as never)}, ${computedAt})
        ON CONFLICT (pool_address) DO UPDATE SET
          qualifies = EXCLUDED.qualifies, volume_24h_usd = EXCLUDED.volume_24h_usd,
          active_hours = EXCLUDED.active_hours, has_trades = EXCLUDED.has_trades,
          has_liquidity = EXCLUDED.has_liquidity, features = EXCLUDED.features,
          snapshot_json = EXCLUDED.snapshot_json, snapshot_sha256 = EXCLUDED.snapshot_sha256,
          sources = EXCLUDED.sources, computed_at = EXCLUDED.computed_at
        WHERE NOT EXISTS (SELECT 1 FROM card_set_leaves l WHERE l.pool_address = cards.pool_address)`;
      for (const rule of RULES) {
        const out = applyRule(rule, merged, t0, nowTs);
        if (!out) continue;
        await tx`
          INSERT INTO outcomes (pool_address, rule_version, rule_code, horizon_days, label, p0,
            p_end, ratio, daily_volumes, price_hit, volume_hit, horizon_ts, source_endpoint,
            source_fetched_at, computed_at)
          VALUES (${pool}, ${rule.version}, ${rule.code}, ${rule.horizonDays}, ${out.label},
            ${out.p0}, ${out.pEnd}, ${out.ratio}, ${tx.json(out.dailyVolumes)}, ${out.priceHit},
            ${out.volumeHit}, ${out.horizonTs}, ${p.ohlcv_endpoint}, ${p.ohlcv_fetched_at},
            ${computedAt})
          ON CONFLICT (pool_address, rule_version) DO UPDATE SET
            label = EXCLUDED.label, p0 = EXCLUDED.p0, p_end = EXCLUDED.p_end,
            ratio = EXCLUDED.ratio, daily_volumes = EXCLUDED.daily_volumes,
            price_hit = EXCLUDED.price_hit, volume_hit = EXCLUDED.volume_hit,
            computed_at = EXCLUDED.computed_at
          WHERE NOT EXISTS (
            SELECT 1 FROM card_set_leaves l WHERE l.pool_address = outcomes.pool_address)`;
      }
    });
    built++;
    if (q) qualifying++;
  });
  ctx.log(`build: ${built} cards (${qualifying} qualifying), ${skipped} without a card price`);
  if (leaked.length)
    ctx.log(`build: ${leaked.length} cards dropped by the leak check\n  ${leaked.join("\n  ")}`);
  return { built, qualifying, skipped };
}
