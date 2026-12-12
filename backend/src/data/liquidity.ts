// Step 5, LP removes: liquidity_events (kind=remove) for PumpSwap and Meteora DAMM v2 pools.
// The endpoint has no time filter and returns newest first, so paging walks back from today
// until it passes T0 (or a page cap). Removes inside the card window become a card feature only
// when paging reached T0; otherwise the feature is unknown.
import { BudgetExceededError, type Response } from "../coingecko/client.ts";
import type { LiquidityLoader } from "./build.ts";
import type { Ctx } from "./context.ts";
import { pmap } from "./ohlcv.ts";
import { LIQUIDITY_EVENT_DEXES } from "./venues.ts";

export const LIQUIDITY_EVENTS = "/onchain/networks/solana/pools/{pool}/liquidity_events";
const D = 86400;

interface LiqBody {
  data?: {
    id: string;
    attributes: {
      block_timestamp: string;
      kind: string;
      base_token_amount?: string;
      quote_token_amount?: string;
      volume_in_usd?: string;
    };
  }[];
  meta?: { next_cursor?: string | null };
}

export async function fetchLiquidity(ctx: Ctx, pool: string, t0: number, maxPages: number) {
  let cursor: string | null = null;
  let pages = 0;
  let status = 0;
  let error: string | null = null;
  let firstPath = "";
  let fetchedAt = new Date();
  let oldest: number | null = null;
  let coversT0 = false;
  const kept: { id: string; ts: number; kind: string; base: number; quote: number; usd: number }[] =
    [];
  do {
    const r: Response<LiqBody> = await ctx.cg.request<LiqBody>({
      task: "liquidity",
      endpoint: LIQUIDITY_EVENTS,
      params: { pool },
      query: { kind: "remove", per_page: 50, cursor },
    });
    pages++;
    status = r.status;
    if (pages === 1) {
      firstPath = r.path;
      fetchedAt = r.fetchedAt;
    }
    if (!r.ok || !r.data) {
      error = r.errorText;
      break;
    }
    for (const e of r.data.data ?? []) {
      const ts = Date.parse(e.attributes.block_timestamp) / 1000;
      oldest = oldest === null ? ts : Math.min(oldest, ts);
      if (ts >= t0 && ts <= t0 + 30 * D)
        kept.push({
          id: e.id,
          ts,
          kind: e.attributes.kind,
          base: Number(e.attributes.base_token_amount),
          quote: Number(e.attributes.quote_token_amount),
          usd: Number(e.attributes.volume_in_usd),
        });
    }
    cursor = r.data.meta?.next_cursor ?? null;
    if (!cursor || (oldest !== null && oldest < t0)) coversT0 = true;
  } while (cursor && !coversT0 && pages < maxPages);
  await ctx.sql.begin(async (tx) => {
    for (const e of kept)
      await tx`
        INSERT INTO liquidity_events (pool_address, event_id, ts, kind, base_amount, quote_amount,
          volume_usd, source_endpoint, fetched_at)
        VALUES (${pool}, ${e.id}, ${e.ts}, ${e.kind}, ${e.base}, ${e.quote}, ${e.usd}, ${firstPath},
          ${fetchedAt})
        ON CONFLICT DO NOTHING`;
    await tx`
      INSERT INTO liquidity_fetches (pool_address, kind, status, pages, covers_t0, oldest_ts,
        n_events_kept, error, source_endpoint, fetched_at)
      VALUES (${pool}, ${"remove"}, ${status}, ${pages}, ${coversT0 && error === null}, ${oldest},
        ${kept.length}, ${error}, ${firstPath}, ${fetchedAt})
      ON CONFLICT (pool_address) DO NOTHING`;
  });
  return { pages, coversT0, kept: kept.length };
}

/** Qualifying PumpSwap / DAMM v2 cards without a liquidity fetch yet. */
export async function enrichLiquidity(
  ctx: Ctx,
  o: { limit: number; maxPages: number; only?: string[] },
) {
  const only = o.only ? ctx.sql`AND c.pool_address IN ${ctx.sql(o.only)}` : ctx.sql``;
  const todo = await ctx.sql`
    SELECT c.pool_address, c.t0 FROM cards c
    WHERE c.qualifies AND c.venue IN ${ctx.sql([...LIQUIDITY_EVENT_DEXES])} ${only}
      AND NOT EXISTS (SELECT 1 FROM liquidity_fetches l WHERE l.pool_address = c.pool_address)
    ORDER BY c.pool_address
    LIMIT ${o.limit}`;
  let pages = 0;
  let covered = 0;
  await pmap([...todo], 4, async (p) => {
    try {
      const r = await fetchLiquidity(ctx, p.pool_address as string, Number(p.t0), o.maxPages);
      pages += r.pages;
      if (r.coversT0) covered++;
    } catch (e) {
      if (e instanceof BudgetExceededError) throw e;
      ctx.log(`liquidity: ${p.pool_address} skipped (${(e as Error).message})`);
    }
  });
  ctx.log(`liquidity: ${todo.length} pools, ${pages} pages, ${covered} cover T0`);
  return todo.length;
}

/** Card feature: LP removes inside [T0, T0+24h), only when paging reached T0. */
export const loadLiquidity: LiquidityLoader = async (ctx, pool, t0) => {
  const [f] = await ctx.sql`
    SELECT covers_t0, source_endpoint, fetched_at FROM liquidity_fetches
    WHERE pool_address = ${pool}`;
  if (!f || !f.covers_t0) return null;
  const [agg] = await ctx.sql`
    SELECT count(*)::int AS n, coalesce(sum(volume_usd), 0) AS usd FROM liquidity_events
    WHERE pool_address = ${pool} AND kind = 'remove' AND ts >= ${t0} AND ts < ${t0 + D}`;
  return {
    features: {
      lp_removes: Number(agg?.n ?? 0),
      lp_removed_usd: Math.round(Number(agg?.usd ?? 0) * 100) / 100,
    },
    endpoint: f.source_endpoint as string,
    fetchedAt: new Date(f.fetched_at as string),
  };
};
