// Step 3, first-24h trades: trades/range over [T0, T0+24h), 300 per page, following the cursor.
// Only qualifying cards are enriched; paging stops at a cap and the row is marked incomplete.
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

export async function fetchTrades24h(ctx: Ctx, pool: string, t0: number, maxPages: number) {
  const trades: Trade[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let status = 0;
  let firstPath = "";
  let fetchedAt = new Date();
  let complete = false;
  let failed = false;
  do {
    const r: Response<TradesBody> = await ctx.cg.request<TradesBody>({
      task: "trades",
      endpoint: TRADES_RANGE,
      params: { pool },
      query: { from: t0, to: t0 + D - 1, per_page: 300, cursor },
    });
    pages++;
    status = r.status;
    if (pages === 1) {
      firstPath = r.path;
      fetchedAt = r.fetchedAt;
    }
    if (!r.ok || !r.data) {
      failed = true;
      break;
    }
    trades.push(...parseTrades(r.data));
    cursor = r.data.meta?.next_cursor ?? null;
    if (!cursor) complete = true;
  } while (cursor && pages < maxPages);
  const features =
    failed && trades.length === 0 ? null : tradeFeatures(trades, t0, complete && !failed);
  await ctx.sql`
    INSERT INTO trades_24h_features (pool_address, from_ts, to_ts, status, pages, trades_fetched,
      complete, features, source_endpoint, fetched_at)
    VALUES (${pool}, ${t0}, ${t0 + D - 1}, ${status}, ${pages}, ${trades.length},
      ${complete && !failed}, ${features ? ctx.sql.json(features as never) : null}, ${firstPath},
      ${fetchedAt})
    ON CONFLICT (pool_address) DO NOTHING`;
  return { pages, trades: trades.length, complete };
}

/** Enriches up to `limit` qualifying cards that have no trades row yet. */
export async function enrichTrades(ctx: Ctx, o: { limit: number; maxPages: number }) {
  const todo = await ctx.sql`
    SELECT c.pool_address, c.t0 FROM cards c
    WHERE c.qualifies
      AND NOT EXISTS (SELECT 1 FROM trades_24h_features t WHERE t.pool_address = c.pool_address)
    ORDER BY c.pool_address
    LIMIT ${o.limit}`;
  let pages = 0;
  let incomplete = 0;
  await pmap([...todo], 4, async (p) => {
    try {
      const r = await fetchTrades24h(ctx, p.pool_address as string, Number(p.t0), o.maxPages);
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
