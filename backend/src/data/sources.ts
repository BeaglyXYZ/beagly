// Public form of a card's sources (issue #69). `cards.sources` keeps the exact request path and
// fetch time for the reveal ("tap a number"), but that path holds the pool address and the
// `before_timestamp` / `from` / `to` of the card window, which name the token and date its launch.
// Before the reveal only `publicSources()` may be served: the endpoint template, the card part it
// fed and the window in words relative to launch. No address, no query, no time.

export interface StoredSource {
  part: string;
  endpoint: string;
  fetched_at?: string | null;
}

export interface PublicSource {
  part: string;
  /** e.g. "/onchain/networks/solana/pools/{pool}/ohlcv/hour" */
  endpoint: string;
  /** The card window the numbers cover, relative to launch. */
  window: string;
  provider: "GeckoTerminal (CoinGecko API)";
}

const WINDOW: Record<string, string> = {
  ohlcv: "hourly candles from the launch hour to 24 hours after launch",
  trades: "trades in the first 24 hours after launch (4 samples of 6 hours, up to 300 trades each)",
  liquidity_events: "liquidity removed in the first 24 hours after launch",
};

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const PLACEHOLDER: Record<string, string> = { pools: "{pool}", tokens: "{token}" };

/** Endpoint path with every address replaced by a placeholder and the query dropped. */
export function endpointTemplate(endpoint: string): string {
  const path = endpoint.split(/[?#]/)[0] ?? "";
  const seg = path.split("/");
  return seg
    .map((s, i) => (BASE58.test(s) ? (PLACEHOLDER[seg[i - 1] ?? ""] ?? "{address}") : s))
    .join("/");
}

function windowOf(template: string): string {
  if (template.includes("/ohlcv/")) return WINDOW.ohlcv as string;
  if (template.endsWith("/trades/range")) return WINDOW.trades as string;
  if (template.endsWith("/liquidity_events")) return WINDOW.liquidity_events as string;
  return "the first 24 hours after launch";
}

export function publicSources(sources: readonly StoredSource[]): PublicSource[] {
  const out = sources.map((s) => {
    const endpoint = endpointTemplate(s.endpoint);
    return {
      part: s.part,
      endpoint,
      window: windowOf(endpoint),
      provider: "GeckoTerminal (CoinGecko API)" as const,
    };
  });
  for (const s of out) assertPublicSource(s);
  return out;
}

const ADDRESS_LIKE = /[1-9A-HJ-NP-Za-km-z]{32,44}/;
const DIGIT_RUN = /\d{7,}/; // unix seconds / ms, slots
const DATE_LIKE = /\d{4}-\d{2}-\d{2}/;
const PARTS = new Set(["price,volume,chart", "trades", "liquidity"]);
const WINDOWS = new Set([...Object.values(WINDOW), "the first 24 hours after launch"]);
/** Every path word our endpoints use; anything else in a template came from the data. */
const PATH_WORDS = new Set([
  "onchain",
  "networks",
  "solana",
  "pools",
  "tokens",
  "ohlcv",
  "minute",
  "hour",
  "day",
  "trades",
  "range",
  "liquidity_events",
  "info",
  "top_holders",
  "{pool}",
  "{token}",
  "{address}",
]);

/**
 * Throws when a public source could identify or date the token. Every field must be one of the
 * fixed texts (part, window, provider) or a template made only of lowercase path words and
 * placeholders from a fixed list, so no value from the data (pool, mint, symbol, pool name, time)
 * can be in it; on top, no address-like run, long digit run (unix time), date or query.
 */
export function assertPublicSource(s: PublicSource): void {
  if (!PARTS.has(s.part)) throw new Error("public source leak: unknown part");
  if (!WINDOWS.has(s.window)) throw new Error("public source leak: unknown window text");
  if (s.provider !== "GeckoTerminal (CoinGecko API)") throw new Error("public source: provider");
  for (const [k, v] of Object.entries(s)) {
    if (typeof v !== "string") throw new Error(`public source: ${k} is not a string`);
    if (ADDRESS_LIKE.test(v)) throw new Error(`public source leak: address-like value in ${k}`);
    if (DIGIT_RUN.test(v)) throw new Error(`public source leak: timestamp-like digits in ${k}`);
    if (DATE_LIKE.test(v)) throw new Error(`public source leak: date in ${k}`);
    if (v.includes("?")) throw new Error(`public source leak: query string in ${k}`);
  }
  const words = s.endpoint.split("/");
  if (words[0] !== "" || words.slice(1).some((w) => !PATH_WORDS.has(w)))
    throw new Error("public source leak: endpoint is not a known template");
}
