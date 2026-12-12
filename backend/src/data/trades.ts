// Step 3, first-24h trades: trades/range over [T0, T0+24h), sampled per 6-hour slice.
// Only qualifying cards are enriched.
import { BudgetExceededError, type Response } from "../coingecko/client.ts";
import type { Ctx } from "./context.ts";
import { parseTrades, type Trade, tradeFeatures } from "./features.ts";
import { pmap } from "./ohlcv.ts";

export const TRADES_RANGE = "/onchain/networks/solana/pools/{pool}/trades/range";
const D = 86400;

interface TradesBody {
  data?: Parameters<typeof parseTrades>[0]["data"];
  meta?: { next_cursor?: string | null };
}

export const SLICES = 4;

/**
 * Fetches the newest page (≤ 300 trades) of each of the four 6-hour slices of [T0, T0+24h).
 * A slice with fewer than 300 trades is complete; when every slice is complete the features are
 * exact, otherwise they describe a sample spread evenly over the day and counts are lower bounds.
 */
export async function fetchTrades24h(ctx: Ctx, pool: string, t0: number, task = "trades") {
  const step = D / SLICES;
  const trades: Trade[] = [];
  const slices: { from: number; to: number; status: number; n: number; complete: boolean }[] = [];
  let firstPath = "";
  let fetchedAt = new Date();
  for (let k = 0; k < SLICES; k++) {
    const from = t0 + k * step;
    const to = from + step - 1;
    const r: Response<TradesBody> = await ctx.cg.request<TradesBody>({
      task,
      endpoint: TRADES_RANGE,
      params: { pool },
      query: { from, to, per_page: 300 },
    });
    if (k === 0) {
      firstPath = r.path;
      fetchedAt = r.fetchedAt;
    }
    const got = r.ok && r.data ? parseTrades(r.data) : [];
    trades.push(...got);
    slices.push({
      from,
      to,
      status: r.status,
      n: got.length,
      complete: r.ok && !r.data?.meta?.next_cursor,
    });
  }
  const failed = slices.some((x) => x.status < 200 || x.status >= 300);
  const complete = slices.every((x) => x.complete);
  const features = failed ? null : tradeFeatures(trades, t0, complete);
  await ctx.sql`
    INSERT INTO trades_24h_features (pool_address, from_ts, to_ts, status, pages, trades_fetched,
      complete, features, source_endpoint, fetched_at, method, slices)
    VALUES (${pool}, ${t0}, ${t0 + D - 1}, ${Math.max(...slices.map((x) => x.status))},
      ${SLICES}, ${trades.length}, ${complete}, ${features ? ctx.sql.json(features as never) : null},
      ${firstPath}, ${fetchedAt}, ${"slices4x300"}, ${ctx.sql.json(slices as never)})
    ON CONFLICT (pool_address) DO NOTHING`;
  return { pages: SLICES, trades: trades.length, complete, features, path: firstPath, fetchedAt };
}

/** Enriches up to `limit` qualifying cards that have no trades row yet. */
/** `only` restricts enrichment to the given card pools. */
export async function enrichTrades(ctx: Ctx, o: { limit: number; only?: string[] }) {
  const only = o.only ? ctx.sql`AND c.pool_address IN ${ctx.sql(o.only)}` : ctx.sql``;
  const todo = await ctx.sql`
    SELECT c.pool_address, c.t0 FROM cards c
    WHERE c.qualifies ${only}
      AND NOT EXISTS (SELECT 1 FROM trades_24h_features t WHERE t.pool_address = c.pool_address)
    ORDER BY c.pool_address
    LIMIT ${o.limit}`;
  let pages = 0;
  let incomplete = 0;
  await pmap([...todo], 4, async (p) => {
    try {
      const r = await fetchTrades24h(ctx, p.pool_address as string, Number(p.t0));
      pages += r.pages;
      if (!r.complete) incomplete++;
    } catch (e) {
      if (e instanceof BudgetExceededError) throw e;
      ctx.log(`trades: ${p.pool_address} skipped (${(e as Error).message})`);
    }
  });
  ctx.log(`trades: ${todo.length} pools, ${pages} pages, ${incomplete} incomplete`);
  return todo.length;
}
