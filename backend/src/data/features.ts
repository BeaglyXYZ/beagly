// Card features: what the player sees, computed only from data inside [T0, T0+24h].
// Nothing here may come from "today" (rule 4): no names, tickers, addresses, dates, absolute
// prices, or any current value (reserve, fdv, holders, security flags). A value we could not
// read is null ("unknown"), never 0 (rule 5). assertNoLeak() enforces this on every card.
import { createHash } from "node:crypto";
import { type Candle, closeBefore } from "./rules.ts";

const H = 3600;
const D = 24 * H;

/** Raised by the qualifying filter and the signal check (dataset-feasibility.md §6). */
export const QUALIFY = { minVolumeUsd: 10_000, minActiveHours: 12 } as const;

export interface OhlcvFeatures {
  volume_usd: number;
  active_hours: number;
  price_change_pct: number | null;
  drawdown_from_high_pct: number | null;
  runup_max_pct: number | null;
  volatility_hourly: number | null;
  last6h_volume_share: number | null;
  first6h_volume_share: number | null;
  top_hour_volume_share: number | null;
  hours_since_last_trade: number | null;
}

export interface ChartPoint {
  h: number; // hours since the first candle of the card window
  o: number; // prices indexed to the card price (p0 = 100)
  hi: number;
  lo: number;
  c: number;
  v: number; // USD volume in that hour
}

const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);

/**
 * Hourly candles the card window can hold: [floor_hour(T0), T0+24h) spans 25 clock hours, or 24
 * when T0 falls exactly on the hour. The upper bound of `active_hours`.
 */
export const CARD_WINDOW_MAX_CANDLES = 25;

/** Candles of the card window: starting in [floor_hour(T0), T0+24h). */
export function cardWindow(series: Candle[], t0: number): Candle[] {
  const start = Math.floor(t0 / H) * H;
  return series.filter((c) => c[0] >= start && c[0] < t0 + D);
}

export function ohlcvFeatures(series: Candle[], t0: number): OhlcvFeatures & { p0: number | null } {
  const w = cardWindow(series, t0);
  const p0 = closeBefore(series, t0 + D)?.close ?? null;
  const vol = w.reduce((s, c) => s + c[5], 0);
  const active = w.filter((c) => c[5] > 0).length;
  if (!w.length || p0 === null)
    return {
      p0,
      volume_usd: vol,
      active_hours: active,
      price_change_pct: null,
      drawdown_from_high_pct: null,
      runup_max_pct: null,
      volatility_hourly: null,
      last6h_volume_share: null,
      first6h_volume_share: null,
      top_hour_volume_share: null,
      hours_since_last_trade: null,
    };
  const first = w[0] as Candle;
  const open = first[1];
  const high = Math.max(...w.map((c) => c[2]));
  const rets: number[] = [];
  for (let i = 1; i < w.length; i++) {
    const a = (w[i - 1] as Candle)[4];
    const b = (w[i] as Candle)[4];
    if (a > 0 && b > 0) rets.push(Math.log(b / a));
  }
  const mean = rets.reduce((s, x) => s + x, 0) / (rets.length || 1);
  const sd =
    rets.length > 1
      ? Math.sqrt(rets.reduce((s, x) => s + (x - mean) ** 2, 0) / (rets.length - 1))
      : null;
  const volIn = (a: number, b: number) =>
    w.filter((c) => c[0] >= a && c[0] < b).reduce((s, c) => s + c[5], 0);
  const traded = w.filter((c) => c[5] > 0);
  const lastTradeEnd = traded.length ? (traded[traded.length - 1] as Candle)[0] + H : null;
  return {
    p0,
    volume_usd: round(vol, 2),
    active_hours: active,
    price_change_pct: open > 0 ? round((p0 / open - 1) * 100, 2) : null,
    drawdown_from_high_pct: high > 0 ? round((p0 / high - 1) * 100, 2) : null,
    runup_max_pct: open > 0 ? round((high / open - 1) * 100, 2) : null,
    volatility_hourly: sd === null ? null : round(sd),
    last6h_volume_share: nullRound(ratio(volIn(t0 + D - 6 * H, t0 + D), vol)),
    first6h_volume_share: nullRound(ratio(volIn(first[0], first[0] + 6 * H), vol)),
    top_hour_volume_share: nullRound(ratio(Math.max(...w.map((c) => c[5])), vol)),
    hours_since_last_trade:
      lastTradeEnd === null ? null : round(Math.max(0, (t0 + D - lastTradeEnd) / H), 2),
  };
}

const nullRound = (x: number | null) => (x === null ? null : round(x));

/** The reveal-safe chart: hourly candles of the card window, prices indexed to p0 = 100. */
export function cardChart(series: Candle[], t0: number, p0: number): ChartPoint[] {
  const w = cardWindow(series, t0);
  const start = w[0]?.[0] ?? 0;
  const ix = (p: number) => round((p / p0) * 100, 3);
  return w.map((c) => ({
    h: (c[0] - start) / H,
    o: ix(c[1]),
    hi: ix(c[2]),
    lo: ix(c[3]),
    c: ix(c[4]),
    v: round(c[5], 2),
  }));
}

// ---- trades
export interface Trade {
  ts: number;
  kind: "buy" | "sell";
  wallet: string;
  volumeUsd: number;
}

export interface TradeFeatures {
  trades: number;
  buys: number;
  sells: number;
  sell_share: number | null;
  sell_volume_share: number | null;
  unique_wallets: number;
  unique_buyers: number;
  unique_sellers: number;
  trades_per_wallet: number | null;
  median_trade_usd: number | null;
  top5_wallet_volume_share: number | null;
  /** False when paging stopped at the cap: counts are lower bounds and shown as such. */
  complete: boolean;
}

interface RawTrade {
  attributes: {
    block_timestamp: string;
    kind: string;
    tx_from_address: string;
    volume_in_usd: string;
  };
}

export function parseTrades(body: { data?: RawTrade[] }): Trade[] {
  return (body.data ?? []).map((t) => ({
    ts: Date.parse(t.attributes.block_timestamp) / 1000,
    kind: t.attributes.kind === "sell" ? "sell" : "buy",
    wallet: t.attributes.tx_from_address,
    volumeUsd: Number(t.attributes.volume_in_usd) || 0,
  }));
}

export function tradeFeatures(trades: Trade[], t0: number, complete: boolean): TradeFeatures {
  const ts = trades.filter((t) => t.ts >= t0 && t.ts < t0 + D);
  const buys = ts.filter((t) => t.kind === "buy");
  const sells = ts.filter((t) => t.kind === "sell");
  const vol = ts.reduce((s, t) => s + t.volumeUsd, 0);
  const sellVol = sells.reduce((s, t) => s + t.volumeUsd, 0);
  const byWallet = new Map<string, number>();
  for (const t of ts) byWallet.set(t.wallet, (byWallet.get(t.wallet) ?? 0) + t.volumeUsd);
  const sizes = ts.map((t) => t.volumeUsd).sort((a, b) => a - b);
  const top5 = [...byWallet.values()]
    .sort((a, b) => b - a)
    .slice(0, 5)
    .reduce((s, v) => s + v, 0);
  const median =
    sizes.length === 0
      ? null
      : sizes.length % 2
        ? (sizes[(sizes.length - 1) / 2] as number)
        : ((sizes[sizes.length / 2 - 1] as number) + (sizes[sizes.length / 2] as number)) / 2;
  return {
    trades: ts.length,
    buys: buys.length,
    sells: sells.length,
    sell_share: ts.length ? round(sells.length / ts.length) : null,
    sell_volume_share: nullRound(ratio(sellVol, vol)),
    unique_wallets: byWallet.size,
    unique_buyers: new Set(buys.map((t) => t.wallet)).size,
    unique_sellers: new Set(sells.map((t) => t.wallet)).size,
    trades_per_wallet: byWallet.size ? round(ts.length / byWallet.size, 3) : null,
    median_trade_usd: median === null ? null : round(median, 2),
    top5_wallet_volume_share: nullRound(ratio(top5, vol)),
    complete,
  };
}

// ---- the card
export interface LiquidityFeatures {
  lp_removes: number;
  lp_removed_usd: number;
}

export interface CardFeatures {
  v: 1;
  venue: string;
  /** Launchpad token whose pool graduated within the card window. */
  graduated_in_window: boolean | null;
  price: Pick<
    OhlcvFeatures,
    "price_change_pct" | "drawdown_from_high_pct" | "runup_max_pct" | "volatility_hourly"
  >;
  volume: Pick<
    OhlcvFeatures,
    | "volume_usd"
    | "active_hours"
    | "last6h_volume_share"
    | "first6h_volume_share"
    | "top_hour_volume_share"
    | "hours_since_last_trade"
  >;
  trades: TradeFeatures | null;
  liquidity: LiquidityFeatures | null;
  chart: ChartPoint[];
}

export function buildCard(a: {
  venue: string;
  series: Candle[];
  t0: number;
  graduatedInWindow: boolean | null;
  trades: TradeFeatures | null;
  liquidity: LiquidityFeatures | null;
}): { card: CardFeatures; p0: number } | null {
  const f = ohlcvFeatures(a.series, a.t0);
  if (f.p0 === null) return null;
  return {
    p0: f.p0,
    card: {
      v: 1,
      venue: a.venue,
      graduated_in_window: a.graduatedInWindow,
      price: {
        price_change_pct: f.price_change_pct,
        drawdown_from_high_pct: f.drawdown_from_high_pct,
        runup_max_pct: f.runup_max_pct,
        volatility_hourly: f.volatility_hourly,
      },
      volume: {
        volume_usd: f.volume_usd,
        active_hours: f.active_hours,
        last6h_volume_share: f.last6h_volume_share,
        first6h_volume_share: f.first6h_volume_share,
        top_hour_volume_share: f.top_hour_volume_share,
        hours_since_last_trade: f.hours_since_last_trade,
      },
      trades: a.trades,
      liquidity: a.liquidity,
      chart: cardChart(a.series, a.t0, f.p0),
    },
  };
}

export const qualifies = (c: CardFeatures) =>
  c.volume.volume_usd >= QUALIFY.minVolumeUsd && c.volume.active_hours >= QUALIFY.minActiveHours;

/** Canonical JSON (sorted keys): the exact bytes whose sha256 goes into the card's meta hash. */
export function canonicalJson(x: unknown): string {
  return JSON.stringify(sortKeys(x));
}
function sortKeys(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(sortKeys);
  if (x && typeof x === "object")
    return Object.fromEntries(
      Object.keys(x)
        .sort()
        .map((k) => [k, sortKeys((x as Record<string, unknown>)[k])]),
    );
  return x;
}
export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

// ---- leak guard
// Key words that identify a token or describe its current state. Keys are split on "_" and case.
const FORBIDDEN_WORDS = new Set([
  "name",
  "symbol",
  "ticker",
  "address",
  "mint",
  "pool",
  "token",
  "date",
  "time",
  "timestamp",
  "ts",
  "created",
  "now",
  "current",
  "today",
  "reserve",
  "liquidity_usd",
  "fdv",
  "mcap",
  "market",
  "cap",
  "holder",
  "holders",
  "score",
  "gt",
  "authority",
  "freeze",
  "url",
  "link",
  "image",
  "coin",
  "id",
  "p0",
  "website",
  "twitter",
  "telegram",
]);
const FORBIDDEN_KEYS = new Set(["price_usd", "price", "close_usd", "base_token_price_usd"]);
const keyWords = (k: string) =>
  k
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split("_")
    .filter(Boolean);
const forbiddenKey = (k: string, isObject: boolean) =>
  (FORBIDDEN_KEYS.has(k.toLowerCase()) && !isObject) ||
  keyWords(k).some((w) => FORBIDDEN_WORDS.has(w));
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ISO_DATE = /\d{4}-\d{2}-\d{2}/;
const ALLOWED_STRINGS = new Set([
  "pumpswap",
  "raydium",
  "raydium-launchlab",
  "meteora-damm-v2",
  "meteora-dbc",
]);

export interface LeakContext {
  strings: string[]; // pool/token addresses, names, symbols
  numbers: number[]; // T0 and every current value (reserve, fdv, price...), and p0
}

// ---- the T0+24h block of a live card
// Holder, security and GT score values are "today only" on CoinGecko, so a historical card can never
// carry them. The live recorder reads them while the pool is 24 hours old; only then may they sit on
// a card, in `at24h`, and only when every value's source was fetched inside
// [T0+24h, T0+24h+maxLagS] and its own as-of time is not later than that.

/** Which recorded part each `at24h` key comes from. A key not listed here is a leak. */
export const AT24H_PARTS = {
  holders_count: "token_info.holders",
  top10_share_pct: "token_info.holders",
  dev_share_pct: "token_info",
  mint_revoked: "token_info",
  freeze_revoked: "token_info",
  honeypot: "token_info",
  gt_score: "token_info",
  top10_ex_lp_share_pct: "top_holders",
} as const;
export type At24hKey = keyof typeof AT24H_PARTS;
export type At24hPart = (typeof AT24H_PARTS)[At24hKey];
/** null = unknown (not read, or not read inside the T0+24h window), never 0. */
export type At24h = {
  [K in At24hKey]: K extends `${string}_revoked` | "honeypot" ? boolean | null : number | null;
};

export interface At24hSource {
  part: At24hPart;
  endpoint: string;
  /** Unix seconds the response was received. */
  fetched_at: number;
  /** Unix seconds the provider says the values are from (holders.last_updated), if it says. */
  as_of: number | null;
}

export interface LiveProvenance {
  t0: number;
  maxLagS: number;
  sources: At24hSource[];
}

/** True when a recorded part may stand for the pool's state at T0+24h. */
export function inAt24hWindow(t0: number, maxLagS: number, fetchedAt: number, asOf: number | null) {
  const due = t0 + 86400;
  return fetchedAt >= due && fetchedAt <= due + maxLagS && (asOf === null || asOf <= due + maxLagS);
}

function checkAt24h(x: unknown, live: LiveProvenance | undefined, nums: number[]) {
  if (!live) throw new Error("leak: at24h block on a card without live provenance");
  if (!x || typeof x !== "object" || Array.isArray(x))
    throw new Error("leak: at24h is not an object");
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
    const part = (AT24H_PARTS as Record<string, At24hPart>)[k];
    if (!part) throw new Error(`leak: forbidden key card.at24h.${k}`);
    if (v === null) continue;
    if (typeof v !== "number" && typeof v !== "boolean")
      throw new Error(`leak: unexpected ${typeof v} at card.at24h.${k}`);
    if (typeof v === "number")
      for (const n of nums)
        if (Math.abs(v - n) <= Math.abs(n) * 1e-9)
          throw new Error(`leak: current or absolute value at card.at24h.${k}`);
    const src = live.sources.find((s) => s.part === part);
    if (!src) throw new Error(`leak: card.at24h.${k} has no recorded source`);
    if (!inAt24hWindow(live.t0, live.maxLagS, src.fetched_at, src.as_of))
      throw new Error(`leak: card.at24h.${k} was not read at T0+24h`);
  }
}

/**
 * Throws if a card carries anything that could identify the token or reveal today's state.
 * `live` is given only for live-recorded cards; without it an `at24h` block is itself a leak.
 */
export function assertNoLeak(card: unknown, ctx: LeakContext, live?: LiveProvenance): void {
  const banned = new Set(ctx.strings.filter(Boolean).map((s) => s.toLowerCase()));
  // Small integers (counts) collide by chance; only distinctive values are matched.
  const nums = ctx.numbers.filter(
    (n) => Number.isFinite(n) && n !== 0 && !(Number.isInteger(n) && Math.abs(n) < 10_000),
  );
  const walk = (x: unknown, path: string) => {
    if (x === null || x === undefined || typeof x === "boolean") return;
    if (typeof x === "string") {
      if (!ALLOWED_STRINGS.has(x)) throw new Error(`leak: unexpected string at ${path}`);
      if (banned.has(x.toLowerCase())) throw new Error(`leak: identifying string at ${path}`);
      if (BASE58.test(x) || ISO_DATE.test(x)) throw new Error(`leak: address or date at ${path}`);
      return;
    }
    if (typeof x === "number") {
      if (Number.isInteger(x) && x > 1_500_000_000 && x < 2_500_000_000)
        throw new Error(`leak: timestamp-like number at ${path}`);
      for (const n of nums)
        if (Math.abs(x - n) <= Math.abs(n) * 1e-9)
          throw new Error(`leak: current or absolute value at ${path}`);
      return;
    }
    if (Array.isArray(x)) {
      x.forEach((v, i) => {
        walk(v, `${path}[${i}]`);
      });
      return;
    }
    if (typeof x === "object") {
      for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
        if (path === "card" && k === "at24h") {
          checkAt24h(v, live, nums);
          continue;
        }
        if (forbiddenKey(k, v !== null && typeof v === "object"))
          throw new Error(`leak: forbidden key ${path}.${k}`);
        walk(v, `${path}.${k}`);
      }
      return;
    }
    throw new Error(`leak: unexpected ${typeof x} at ${path}`);
  };
  walk(card, "card");
}
