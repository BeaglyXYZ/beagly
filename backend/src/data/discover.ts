// Step 1, discovery: Solana pools 8–180 days old by default in collect (31 when run alone), per venue, from the megafilter.
//
// Megafilter metric filters use today's values (they would leak the answer), so the only filters
// sent are the age window and the DEX. Pool age is relative to "now", so we work with absolute
// windows of pool_created_at (aligned to UTC), send the relative hour range rounded inwards and keep
// only pools whose pool_created_at falls inside the absolute window. Page 1 of a window
// holds its newest 20 pools; spreading many narrow windows across launch weeks gives the spread.
import { createHash } from "node:crypto";
import type { Ctx } from "./context.ts";
import { MAJOR_TOKENS } from "./venues.ts";

export const MEGAFILTER = "/onchain/pools/megafilter";
const HOUR = 3600_000;
const DAY = 24 * HOUR;

export interface Window {
  start: number; // ms, inclusive
  end: number; // ms, exclusive
  week: string; // ISO date of the Monday (UTC) of `start`
}

export function mondayOf(ms: number): string {
  const d = new Date(ms);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = Monday
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow))
    .toISOString()
    .slice(0, 10);
}

/** Absolute windows of `windowHours`, aligned to UTC, fully inside [now-maxAge, now-minAge]. */
export function planWindows(
  nowMs: number,
  minAgeDays: number,
  maxAgeDays: number,
  windowHours: number,
): Window[] {
  const w = windowHours * HOUR;
  const first = Math.ceil((nowMs - maxAgeDays * DAY) / w) * w;
  const lastEnd = Math.floor((nowMs - minAgeDays * DAY) / w) * w;
  const out: Window[] = [];
  for (let s = first; s + w <= lastEnd; s += w)
    out.push({ start: s, end: s + w, week: mondayOf(s) });
  return out;
}

const rank = (...parts: (string | number)[]) =>
  createHash("sha256").update(parts.join("|")).digest("hex");

/**
 * Deterministic order for visiting windows: shuffled within each launch week by (seed, dex), then
 * interleaved week by week, so any prefix is spread evenly across weeks.
 */
export function orderWindows(windows: Window[], seed: string, dex: string): Window[] {
  const byWeek = new Map<string, Window[]>();
  for (const w of windows) {
    const list = byWeek.get(w.week) ?? [];
    list.push(w);
    byWeek.set(w.week, list);
  }
  const weeks = [...byWeek.keys()].sort((a, b) =>
    rank(seed, dex, a).localeCompare(rank(seed, dex, b)),
  );
  const lists = weeks.map((wk) =>
    (byWeek.get(wk) ?? []).sort((a, b) =>
      rank(seed, dex, a.start).localeCompare(rank(seed, dex, b.start)),
    ),
  );
  const out: Window[] = [];
  for (let i = 0; out.length < windows.length; i++)
    for (const l of lists) if (l[i]) out.push(l[i] as Window);
  return out;
}

/**
 * Relative age range sent to the megafilter, rounded inwards so it never reaches outside the
 * absolute window. Page 1 holds the newest pools of the range; a range that reached past the
 * window's end could fill page 1 with pools outside it (seen live: 20 PumpSwap pools in 20
 * minutes in July 2026).
 */
export function relativeHours(nowMs: number, w: Window) {
  return {
    hour_min: Math.max(0, Math.ceil((nowMs - w.end) / HOUR)),
    hour_max: Math.floor((nowMs - w.start) / HOUR),
  };
}

// ---- megafilter response
interface MfToken {
  id: string;
  type: string;
  attributes: {
    address: string;
    name?: string;
    symbol?: string;
    coingecko_coin_id?: string | null;
  };
}
interface MfPool {
  attributes: {
    address: string;
    name?: string;
    pool_created_at: string;
    reserve_in_usd?: string | null;
    fdv_usd?: string | null;
    market_cap_usd?: string | null;
    base_token_price_usd?: string | null;
    volume_usd?: { h24?: string | null };
    transactions?: { h24?: { buys?: number; sells?: number } };
  };
  relationships: {
    base_token: { data: { id: string } };
    quote_token: { data: { id: string } };
    dex: { data: { id: string } };
  };
}
export interface MfResponse {
  data: MfPool[];
  included?: MfToken[];
}

export interface DiscoveredPool {
  pool_address: string;
  dex: string;
  base_token: string;
  quote_token: string;
  pool_name: string | null;
  base_symbol: string | null;
  quote_symbol: string | null;
  base_coingecko_coin_id: string | null;
  pool_created_at: string;
  now_snapshot: Record<string, unknown>;
}

const addr = (id: string) => id.replace(/^solana_/, "");
const num = (x: unknown) => (x === null || x === undefined || x === "" ? null : Number(x));

/**
 * Pools from one megafilter page that are usable as cards: inside the absolute window, base token
 * not a major and without a coingecko_coin_id (an established token, not a new launch).
 */
export function filterPage(
  body: MfResponse,
  w: Window,
  fetchedAt: Date,
): { all: number; kept: DiscoveredPool[] } {
  const tokens = new Map((body.included ?? []).map((t) => [addr(t.id), t.attributes]));
  const kept: DiscoveredPool[] = [];
  for (const p of body.data ?? []) {
    const a = p.attributes;
    const created = Date.parse(a.pool_created_at);
    if (!(created >= w.start && created < w.end)) continue;
    const base = addr(p.relationships.base_token.data.id);
    const quote = addr(p.relationships.quote_token.data.id);
    if (MAJOR_TOKENS.has(base)) continue;
    const bt = tokens.get(base);
    const coinId = bt?.coingecko_coin_id ?? null;
    if (coinId) continue;
    kept.push({
      pool_address: a.address,
      dex: p.relationships.dex.data.id,
      base_token: base,
      quote_token: quote,
      pool_name: a.name ?? null,
      base_symbol: bt?.symbol ?? null,
      quote_symbol: tokens.get(quote)?.symbol ?? null,
      base_coingecko_coin_id: coinId,
      pool_created_at: a.pool_created_at,
      // Today's values. Reveal-only, never on a card.
      now_snapshot: {
        as_of: fetchedAt.toISOString(),
        reserve_in_usd: num(a.reserve_in_usd),
        fdv_usd: num(a.fdv_usd),
        market_cap_usd: num(a.market_cap_usd),
        price_usd: num(a.base_token_price_usd),
        volume_h24_usd: num(a.volume_usd?.h24),
        tx_h24: (a.transactions?.h24?.buys ?? 0) + (a.transactions?.h24?.sells ?? 0),
      },
    });
  }
  return { all: body.data?.length ?? 0, kept };
}

/** Deterministic sample of at most `n` pools from a page. */
export function samplePools<T extends { pool_address: string }>(
  pools: T[],
  n: number,
  seed: string,
) {
  return [...pools]
    .sort((a, b) => rank(seed, a.pool_address).localeCompare(rank(seed, b.pool_address)))
    .slice(0, n);
}

export interface DiscoverOptions {
  dex: string;
  /** Number of windows to fetch in this call (each costs one megafilter call). */
  windows: number;
  perWindow: number;
  seed: string;
  minAgeDays?: number;
  maxAgeDays?: number;
  windowHours?: number;
  /** Page to fetch. Page n > 1 is only fetched for windows whose page n−1 was full (20 pools). */
  page?: number;
  /** Only windows starting in these launch weeks (ISO Monday dates). */
  weeks?: string[];
  now?: number;
}

const PAGE_SIZE = 20;

/**
 * Fetches one page of the next `windows` windows for one DEX that do not have it yet. Sparse venues
 * use wide windows (e.g. 168 h) and further pages; busy ones narrow windows and page 1.
 * Returns the number of pools kept.
 */
export async function discover(ctx: Ctx, o: DiscoverOptions): Promise<number> {
  const now = o.now ?? Date.now();
  const all = orderWindows(
    planWindows(now, o.minAgeDays ?? 31, o.maxAgeDays ?? 180, o.windowHours ?? 6),
    o.seed,
    o.dex,
  );
  const pageNo = o.page ?? 1;
  const key = (start: unknown, end: unknown) =>
    `${new Date(start as string).getTime()}-${new Date(end as string).getTime()}`;
  const rows = await ctx.sql`
    SELECT window_start, window_end, page, n_pools FROM discovery_pages WHERE dex = ${o.dex}`;
  const have = new Set(
    rows.filter((r) => r.page === pageNo).map((r) => key(r.window_start, r.window_end)),
  );
  const fullPrev = new Set(
    rows
      .filter((r) => r.page === pageNo - 1 && r.n_pools >= PAGE_SIZE)
      .map((r) => key(r.window_start, r.window_end)),
  );
  const todo = all
    .filter((w) => !o.weeks || o.weeks.includes(w.week))
    .filter((w) => !have.has(key(w.start, w.end)))
    .filter((w) => pageNo === 1 || fullPrev.has(key(w.start, w.end)))
    .slice(0, o.windows);
  let kept = 0;
  await Promise.all(
    todo.map(async (w) => {
      const rel = relativeHours(now, w);
      const r = await ctx.cg.request<MfResponse>({
        task: "discover",
        endpoint: MEGAFILTER,
        query: {
          networks: "solana",
          dexes: o.dex,
          pool_created_hour_min: rel.hour_min,
          pool_created_hour_max: rel.hour_max,
          sort: "pool_created_at_desc",
          include: "base_token,quote_token,dex",
          page: pageNo,
        },
      });
      const page = r.ok && r.data ? filterPage(r.data, w, r.fetchedAt) : { all: 0, kept: [] };
      const pick = samplePools(
        page.kept,
        o.perWindow,
        pageNo === 1 ? `${o.seed}|${w.start}` : `${o.seed}|${w.start}|${pageNo}`,
      );
      await ctx.sql.begin(async (tx) => {
        for (const p of pick) {
          await tx`
            INSERT INTO pools (pool_address, dex, base_token, quote_token, pool_name, base_symbol,
              quote_symbol, base_coingecko_coin_id, pool_created_at, launch_week,
              discovery_window_start, now_snapshot, source_endpoint, fetched_at)
            VALUES (${p.pool_address}, ${p.dex}, ${p.base_token}, ${p.quote_token}, ${p.pool_name},
              ${p.base_symbol}, ${p.quote_symbol}, ${p.base_coingecko_coin_id}, ${p.pool_created_at},
              ${mondayOf(Date.parse(p.pool_created_at))}, ${new Date(w.start)},
              ${tx.json(p.now_snapshot as never)}, ${r.path}, ${r.fetchedAt})
            ON CONFLICT (pool_address) DO NOTHING`;
        }
        await tx`
          INSERT INTO discovery_pages (dex, window_start, window_end, page, hour_min, hour_max,
            status, n_pools, n_kept, source_endpoint, fetched_at)
          VALUES (${o.dex}, ${new Date(w.start)}, ${new Date(w.end)}, ${pageNo}, ${rel.hour_min},
            ${rel.hour_max}, ${r.status}, ${page.all}, ${pick.length}, ${r.path}, ${r.fetchedAt})
          ON CONFLICT DO NOTHING`;
      });
      kept += pick.length;
    }),
  );
  ctx.log(`discover ${o.dex} page ${pageNo}: ${todo.length} windows, ${kept} pools kept`);
  return kept;
}
