// Pure parts of the live recorder: parse the T0+24h responses and build the live card.
// No DB, no API, no clock. The card is the historical card (src/data/features.ts, same features,
// same window, same p0) plus an `at24h` block of values that are only honest when read at T0+24h.
import {
  type At24h,
  type At24hPart,
  type At24hSource,
  assertNoLeak,
  buildCard,
  type CardFeatures,
  canonicalJson,
  inAt24hWindow,
  type LeakContext,
  ohlcvFeatures,
  QUALIFY,
  sha256Hex,
  type TradeFeatures,
} from "../data/features.ts";
import type { Candle } from "../data/rules.ts";
import { MAJOR_TOKENS } from "../data/venues.ts";

const toTs = (iso: unknown): number | null => {
  if (typeof iso !== "string") return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
};
/** A number from a CoinGecko string/number field; anything unreadable is null, never 0. */
const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === "") return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
};
const round = (x: number | null, d = 4) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);

// ---- token info (/onchain/networks/solana/tokens/{token}/info)
export interface TokenInfoBody {
  data?: {
    attributes?: {
      gt_score?: number | null;
      holders?: {
        count?: number | null;
        distribution_percentage?: { top_10?: string | null } | null;
        last_updated?: string | null;
      } | null;
      mint_authority?: string | null;
      freeze_authority?: string | null;
      is_honeypot?: string | null;
      developer_holding_percentage?: string | null;
    };
  };
}

/** "no" authority = revoked. Anything but "yes"/"no" is unknown. */
const revoked = (x: unknown): boolean | null => (x === "no" ? true : x === "yes" ? false : null);
const yesNo = (x: unknown): boolean | null => (x === "yes" ? true : x === "no" ? false : null);

/** Only the fields the card and reveal use, as read (stored in live_snapshots.token_info). */
export function tokenInfoFields(body: TokenInfoBody | null) {
  const a = body?.data?.attributes;
  if (!a) return null;
  return {
    gt_score: num(a.gt_score),
    holders_count: num(a.holders?.count),
    top10_pct: num(a.holders?.distribution_percentage?.top_10),
    holders_last_updated: a.holders?.last_updated ?? null,
    mint_authority: a.mint_authority ?? null,
    freeze_authority: a.freeze_authority ?? null,
    is_honeypot: a.is_honeypot ?? null,
    developer_holding_percentage: num(a.developer_holding_percentage),
  };
}

// ---- top holders (/onchain/networks/solana/tokens/{token}/top_holders)
export interface TopHoldersBody {
  data?:
    | {
        attributes?: {
          last_updated_at?: string | null;
          holders?: { rank?: number; label?: string | null; percentage?: string | null }[];
        };
      }
    | unknown[];
}

/** Summary only: no holder addresses are kept. Null when the list is empty or unreadable. */
export function topHoldersSummary(body: TopHoldersBody | null) {
  const d = body?.data;
  if (!d || Array.isArray(d)) return null;
  const list = d.attributes?.holders ?? [];
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const pct = sorted.map((h) => num(h.percentage));
  if (pct.some((p) => p === null)) return null;
  const isLp = (h: { label?: string | null }) => (h.label ?? "").toUpperCase() === "LP";
  const nonLp = sorted.filter((h) => !isLp(h)).slice(0, 10);
  const sum = (xs: { percentage?: string | null }[]) =>
    xs.reduce((s, h) => s + (num(h.percentage) ?? 0), 0);
  return {
    n: sorted.length,
    n_lp: sorted.filter(isLp).length,
    top10_pct: round(sum(sorted.slice(0, 10))),
    top10_ex_lp_pct: round(sum(nonLp)),
    last_updated_at: d.attributes?.last_updated_at ?? null,
  };
}

export interface Read<T> {
  body: T | null;
  endpoint: string;
  fetchedAt: number; // unix seconds
}

/**
 * The `at24h` block and its sources. A part read outside [T0+24h, T0+24h+lag], or whose own as-of
 * time is later than that, contributes nothing: its fields stay null (unknown).
 */
export function buildAt24h(
  t0: number,
  lagS: number,
  info: Read<TokenInfoBody> | null,
  holders: Read<TopHoldersBody> | null,
): { at24h: At24h; sources: At24hSource[] } {
  const at24h: At24h = {
    holders_count: null,
    top10_share_pct: null,
    dev_share_pct: null,
    mint_revoked: null,
    freeze_revoked: null,
    honeypot: null,
    gt_score: null,
    top10_ex_lp_share_pct: null,
  };
  const sources: At24hSource[] = [];
  const accept = (part: At24hPart, r: Read<unknown>, asOf: number | null) => {
    if (!inAt24hWindow(t0, lagS, r.fetchedAt, asOf)) return false;
    sources.push({ part, endpoint: r.endpoint, fetched_at: r.fetchedAt, as_of: asOf });
    return true;
  };
  const f = info ? tokenInfoFields(info.body) : null;
  if (info && f) {
    const sec = {
      dev_share_pct: round(f.developer_holding_percentage),
      mint_revoked: revoked(f.mint_authority),
      freeze_revoked: revoked(f.freeze_authority),
      honeypot: yesNo(f.is_honeypot),
      gt_score: round(f.gt_score, 2),
    };
    if (Object.values(sec).some((v) => v !== null) && accept("token_info", info, null))
      Object.assign(at24h, sec);
    // Holder figures need the provider's own timestamp: without it we cannot tell when they are from.
    const asOf = toTs(f.holders_last_updated);
    const hold = { holders_count: f.holders_count, top10_share_pct: round(f.top10_pct) };
    if (
      asOf !== null &&
      Object.values(hold).some((v) => v !== null) &&
      accept("token_info.holders", info, asOf)
    )
      Object.assign(at24h, hold);
  }
  const th = holders ? topHoldersSummary(holders.body) : null;
  if (holders && th && th.top10_ex_lp_pct !== null) {
    const asOf = toTs(th.last_updated_at);
    if (accept("top_holders", holders, asOf)) at24h.top10_ex_lp_share_pct = th.top10_ex_lp_pct;
  }
  return { at24h, sources };
}

// ---- pool info (/onchain/networks/solana/pools/{pool})
export interface PoolInfoBody {
  data?: {
    attributes?: {
      address?: string;
      name?: string;
      pool_created_at?: string;
      reserve_in_usd?: string | null;
      fdv_usd?: string | null;
    };
    relationships?: {
      base_token?: { data?: { id?: string } };
      quote_token?: { data?: { id?: string } };
      dex?: { data?: { id?: string } };
    };
  };
}

const addr = (id: string | undefined) => (id ? id.replace(/^solana_/, "") : null);

export function poolInfoFields(body: PoolInfoBody | null) {
  const d = body?.data;
  if (!d?.attributes) return null;
  return {
    dex: d.relationships?.dex?.data?.id ?? null,
    base_token: addr(d.relationships?.base_token?.data?.id),
    quote_token: addr(d.relationships?.quote_token?.data?.id),
    pool_created_at: toTs(d.attributes.pool_created_at),
    name: d.attributes.name ?? null,
    // Values at T0+24h: kept for the reveal, not on the card.
    reserve_in_usd: num(d.attributes.reserve_in_usd),
    fdv_usd: num(d.attributes.fdv_usd),
  };
}

export type PoolInfo = NonNullable<ReturnType<typeof poolInfoFields>>;

/** Venues recorded live: launchpad venues would need the `launchpad_new` firehose and a merged series. */
export const LIVE_VENUES = new Set(["pumpswap", "raydium", "meteora-damm-v2"]);

/** Why a pool is not recorded, or null when it is. */
export function ignoreReason(p: PoolInfo, token: string): string | null {
  if (!p.dex || !LIVE_VENUES.has(p.dex)) return `venue ${p.dex ?? "unknown"} is not recorded live`;
  if (p.base_token !== token) return "the new token is not the pool's base token";
  if (MAJOR_TOKENS.has(token)) return "major token";
  return null;
}

/**
 * Cheap check at T0+24h, before spending calls on token info and holders: with every candle so far
 * (the last one may still be open) the pool must be within reach of the qualifying filter. Lenient
 * on purpose (half the volume, one hour short): the real filter runs on the closed candles.
 */
export function mayQualify(series: Candle[], t0: number) {
  const f = ohlcvFeatures(series, t0);
  const ok =
    f.volume_usd >= QUALIFY.minVolumeUsd / 2 && f.active_hours >= QUALIFY.minActiveHours - 1;
  return { ok, volume_usd: f.volume_usd, active_hours: f.active_hours };
}

// ---- the live card
export type LiveCard = CardFeatures & { at24h: At24h };

export interface LiveCardInput {
  venue: string;
  series: Candle[];
  t0: number;
  trades: TradeFeatures | null;
  at24h: At24h;
  at24hSources: At24hSource[];
  lagS: number;
  /** Identifying strings (pool, token, name, symbol) and current values that must not appear. */
  leak: LeakContext;
}

/**
 * Builds the card and runs the leak guard with live provenance. Returns null when there is no card
 * price (no candle before T0+24h). Throws on a leak.
 */
export function buildLiveCard(a: LiveCardInput) {
  const b = buildCard({
    venue: a.venue,
    series: a.series,
    t0: a.t0,
    graduatedInWindow: null,
    trades: a.trades,
    liquidity: null,
  });
  if (!b) return null;
  const card: LiveCard = { ...b.card, at24h: a.at24h };
  assertNoLeak(
    card,
    { strings: a.leak.strings, numbers: [a.t0, b.p0, ...a.leak.numbers] },
    { t0: a.t0, maxLagS: a.lagS, sources: a.at24hSources },
  );
  const snapshot = canonicalJson(card);
  return { card, p0: b.p0, snapshot, sha256: sha256Hex(snapshot) };
}
