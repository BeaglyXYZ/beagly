// Step 2, screening: hourly OHLCV per pool. One call (limit 1000, before_timestamp T0+31d) covers
// T0−10d to T0+31d: the card, the reveal chart and both horizons. Launchpad pools are followed to
// their migration destination (token info), whose series is merged in at labelling time.
import { BudgetExceededError } from "../coingecko/client.ts";
import type { Ctx } from "./context.ts";
import { type Candle, mergeSeries } from "./rules.ts";
import { LAUNCHPADS } from "./venues.ts";

export const OHLCV_HOUR = "/onchain/networks/solana/pools/{pool}/ohlcv/hour";
export const TOKEN_INFO = "/onchain/networks/solana/tokens/{token}/info";
const D = 86400;

/** Launchpad pools whose own first-24h volume reaches this get a token info call to find a migration. */
export const MIGRATION_CHECK_MIN_VOLUME_USD = 1000;

interface OhlcvBody {
  data?: { attributes?: { ohlcv_list?: Candle[] } };
}

export async function fetchOhlcv(
  ctx: Ctx,
  pool: string,
  seriesPool: string,
  t0: number,
): Promise<number> {
  const before = t0 + 31 * D;
  const r = await ctx.cg.request<OhlcvBody>({
    task: "ohlcv",
    endpoint: OHLCV_HOUR,
    params: { pool: seriesPool },
    query: { before_timestamp: before, limit: 1000, currency: "usd" },
  });
  const list = (r.ok ? (r.data?.data?.attributes?.ohlcv_list ?? []) : []).filter(
    (c) => Array.isArray(c) && c.length >= 6 && c.every((x) => Number.isFinite(x)),
  );
  await ctx.sql.begin(async (tx) => {
    if (list.length) {
      const rows = list.map((c) => ({
        pool_address: pool,
        series_pool: seriesPool,
        ts: c[0],
        open: c[1],
        high: c[2],
        low: c[3],
        close: c[4],
        volume_usd: c[5],
        source_endpoint: r.path,
        fetched_at: r.fetchedAt,
      }));
      for (let i = 0; i < rows.length; i += 500)
        await tx`INSERT INTO ohlcv_hourly ${tx(rows.slice(i, i + 500))} ON CONFLICT DO NOTHING`;
    }
    await tx`
      INSERT INTO ohlcv_fetches (pool_address, series_pool, before_timestamp, status, n_candles,
        source_endpoint, fetched_at)
      VALUES (${pool}, ${seriesPool}, ${before}, ${r.status}, ${list.length}, ${r.path}, ${r.fetchedAt})
      ON CONFLICT (pool_address, series_pool) DO NOTHING`;
  });
  return list.length;
}

interface TokenInfoBody {
  data?: {
    attributes?: {
      launchpad_details?: {
        migrated_destination_pool_address?: string | null;
        completed_at?: string | null;
      } | null;
    };
  };
}

export async function fetchTokenInfo(ctx: Ctx, token: string) {
  const r = await ctx.cg.request<TokenInfoBody>({
    task: "token_info",
    endpoint: TOKEN_INFO,
    params: { token },
  });
  // Only launchpad_details is kept: everything else in token info is a current value.
  const lp = r.ok ? (r.data?.data?.attributes?.launchpad_details ?? null) : null;
  const migrated = lp?.migrated_destination_pool_address ?? null;
  const at = lp?.completed_at ?? null;
  await ctx.sql`
    INSERT INTO token_info (token, status, launchpad_details, migrated_pool, migrated_at,
      source_endpoint, fetched_at)
    VALUES (${token}, ${r.status}, ${lp ? ctx.sql.json(lp as never) : null}, ${migrated}, ${at},
      ${r.path}, ${r.fetchedAt})
    ON CONFLICT (token) DO NOTHING`;
  return { migrated, at };
}

export async function loadSeries(
  ctx: Pick<Ctx, "sql">,
  pool: string,
): Promise<{ own: Candle[]; merged: Candle[]; migratedPool: string | null }> {
  const rows = await ctx.sql`
    SELECT series_pool, ts, open, high, low, close, volume_usd FROM ohlcv_hourly
    WHERE pool_address = ${pool} ORDER BY ts`;
  const own: Candle[] = [];
  const other: Candle[] = [];
  let migratedPool: string | null = null;
  for (const r of rows) {
    const c: Candle = [r.ts, r.open, r.high, r.low, r.close, r.volume_usd];
    if (r.series_pool === pool) own.push(c);
    else {
      other.push(c);
      migratedPool = r.series_pool as string;
    }
  }
  return { own, merged: other.length ? mergeSeries(own, other) : own, migratedPool };
}

/** First-24h volume of the pool's own series, for the migration check. */
function firstDayVolume(own: Candle[], t0: number): number {
  const start = Math.floor(t0 / 3600) * 3600;
  return own.filter((c) => c[0] >= start && c[0] < t0 + D).reduce((s, c) => s + c[5], 0);
}

export async function pmap<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++] as T);
    }),
  );
}

/**
 * Fetches OHLCV for up to `limit` discovered pools that have none yet (oldest discovered first),
 * then follows launchpad migrations. Idempotent: a pool with an ohlcv_fetches row is never refetched.
 */
export async function screen(ctx: Ctx, o: { limit: number; dex?: string }): Promise<number> {
  const dexFilter = o.dex ? ctx.sql`AND p.dex = ${o.dex}` : ctx.sql``;
  const todo = await ctx.sql`
    SELECT p.pool_address, p.dex, p.base_token, extract(epoch FROM p.pool_created_at)::bigint AS t0
    FROM pools p
    WHERE NOT EXISTS (SELECT 1 FROM ohlcv_fetches f
                      WHERE f.pool_address = p.pool_address AND f.series_pool = p.pool_address)
      ${dexFilter}
    ORDER BY p.fetched_at, p.pool_address
    LIMIT ${o.limit}`;
  let done = 0;
  await pmap([...todo], 8, async (p) => {
    const pool = p.pool_address as string;
    const t0 = Number(p.t0);
    try {
      await fetchOhlcv(ctx, pool, pool, t0);
      done++;
      if (LAUNCHPADS.has(p.dex as string)) await followMigration(ctx, pool, p.base_token, t0);
    } catch (e) {
      if (e instanceof BudgetExceededError) throw e;
      ctx.log(`screen: ${pool} skipped, will retry on the next run (${(e as Error).message})`);
    }
  });
  ctx.log(`screen: ${done} pools`);
  return done;
}

async function followMigration(ctx: Ctx, pool: string, token: string, t0: number) {
  const { own } = await loadSeries(ctx, pool);
  if (firstDayVolume(own, t0) < MIGRATION_CHECK_MIN_VOLUME_USD) return;
  const [known] = await ctx.sql`SELECT migrated_pool FROM token_info WHERE token = ${token}`;
  const migrated = known
    ? (known.migrated_pool as string | null)
    : (await fetchTokenInfo(ctx, token)).migrated;
  if (!migrated || migrated === pool) return;
  const [has] = await ctx.sql`
    SELECT 1 FROM ohlcv_fetches WHERE pool_address = ${pool} AND series_pool = ${migrated}`;
  if (!has) await fetchOhlcv(ctx, pool, migrated, t0);
}
