// Beagly REST API v1: the contract between backend/ (Hono) and frontend/app. Types only, no
// runtime code. Every route is under `/v1`. Money is tUSDC base units (6 decimals) as decimal
// strings; times are unix seconds; hashes and roots are 32-byte lowercase hex; addresses base58.
//
// Leak rule (root CLAUDE.md rule 4): a `DisguisedCard` holds only T0+24h values and no name,
// ticker, address, date or link. Identity and outcome appear only in a `Reveal`, which the API
// returns only after the prediction is final (Practice: after the pick; Quick: after the settle
// tx; Royale: after the round's reveal phase). Set 4 (Daily Challenge) is never served here.

export type Side = "RUG" | "RUN";
/** Onchain outcome encoding (hash.ts): 0 = RUN, 1 = RUG. */
export type OutcomeCode = 0 | 1;
export type SetKind = "practice" | "quick" | "royale";

/** One hourly candle of the card window, prices indexed to the card price (p0 = 100). */
export interface ChartPoint {
  /** Hours since the first candle of the window. */
  h: number;
  o: number;
  hi: number;
  lo: number;
  c: number;
  /** USD volume in that hour. */
  v: number;
}

/** The T0+24h card features (backend `CardFeatures`, version 1). `null` = unknown, never 0. */
export interface CardFeaturesV1 {
  v: 1;
  venue: string;
  graduated_in_window: boolean | null;
  price: {
    price_change_pct: number | null;
    drawdown_from_high_pct: number | null;
    runup_max_pct: number | null;
    volatility_hourly: number | null;
  };
  volume: {
    volume_usd: number | null;
    active_hours: number | null;
    last6h_volume_share: number | null;
    first6h_volume_share: number | null;
    top_hour_volume_share: number | null;
    hours_since_last_trade: number | null;
  };
  trades: {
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
    /** False when the trade sample hit the page cap: values are lower bounds. */
    complete: boolean;
  } | null;
  liquidity: { lp_removes: number; lp_removed_usd: number } | null;
  chart: ChartPoint[];
}

/** Where a number on the card came from ("tap a number"). */
export interface Source {
  endpoint: string;
  fetchedAt: number;
}

export interface DisguisedCard {
  setId: number;
  leafIndex: number;
  /** Display name such as "Token #4821": stable per (set, leaf), says nothing about the token. */
  alias: string;
  features: CardFeaturesV1;
  sources: Record<string, Source>;
}

/** A Detective hint (backend `src/detective`, no LLM): statistics from revealed cards only. */
export interface Hint {
  feature: string;
  text: string;
  /** RUG share among revealed cards in the same bucket, and how many cards that is. */
  bucketRugShare: number;
  bucketN: number;
  baseRugShare: number;
  pointsTo: Side;
}

export interface HintsResponse {
  detectiveVersion: string;
  ruleVersion: string;
  hints: Hint[];
}

/** Everything that may be shown once a prediction is final. */
export interface Reveal {
  setId: number;
  leafIndex: number;
  outcome: Side;
  ruleVersion: string;
  identity: {
    name: string;
    symbol: string;
    mint: string;
    pool: string;
    /** Pool creation time (T0). */
    launchedAt: number;
    geckoterminalTokenUrl: string;
    geckoterminalPoolUrl: string;
    /** Only when the token has a CoinGecko coin id. */
    coingeckoUrl: string | null;
  };
  /** Hourly chart from T0 to T0+7d (the answer window), indexed to p0 = 100. */
  chartToAnswer: ChartPoint[];
  /** T0+7d to T0+30d, shown apart as "what came after", never part of the answer. */
  chartAfter: ChartPoint[];
  /** The numbers the rule used: price ratio at T0+7d and the last 3 daily volumes. */
  ruleInputs: { priceRatio: number | null; dailyVolumesUsd: number[] };
  /** Clues that pointed the right way, and the ones that misled. */
  clues: { missed: Hint[]; misleading: Hint[] };
  /** Recompute leaf → root with @beagly/shared and compare with the CardSet account. */
  proof: {
    snapshotSha256: string;
    metaHash: string;
    salt: string;
    leafHash: string;
    path: string[];
    root: string;
    cardSetAddress: string;
    publishTx: string | null;
  };
}

export interface CardSetInfo {
  setId: number;
  kind: SetKind;
  address: string;
  root: string;
  leafCount: number;
  depth: number;
  ruleVersion: string;
  pRugBps: number;
  /** Quick only: fixed stake per card. "0" for Practice and Royale. */
  stake: string;
  publishTx: string | null;
}

// ---- routes (request → response) -------------------------------------------------------------
//
// GET  /v1/sets                                   → { sets: CardSetInfo[] }      (sets 1–3, never 4)
// GET  /v1/practice/next?set=1&exclude=1,2,3       → DisguisedCard                 (random unseen leaf)
// GET  /v1/cards/:setId/:leafIndex/hints           → HintsResponse                 (no outcome)
// POST /v1/practice/predict { setId, leafIndex, side } → { correct: boolean; reveal: Reveal }
//        Practice is offchain: the pick is not stored; the reveal comes back at once.
// GET  /v1/reveal/:setId/:leafIndex                → Reveal
//        Quick and Royale only after the settle / round reveal is onchain; 403 before.
// GET  /v1/quick/deal/:dealAddress                 → { cards: DisguisedCard[] }    (drawn, unpredicted)
// POST /v1/relay/quick { tx }                       → { signature }  relayer co-signs predict+settle
// POST /v1/faucet { wallet }                        → { signature; amount; nextClaimAt }
// GET  /v1/faucet/status?wallet=                   → { nextClaimAt: number | null }
// GET  /v1/rooms                                   → { rooms: RoomSummary[] }
// GET  /v1/rooms/:address/round                    → { round; phase; endsAt; card: DisguisedCard | null }
// GET  /v1/leaderboard?mode=practice|quick|royale  → { rows: { wallet: string; score: number }[] }
//
// Errors: HTTP 4xx/5xx with `{ error: { code: string; message: string } }` (message is plain
// language, safe to show). Every response that carries CoinGecko data also carries `attribution`
// (see ATTRIBUTION).

export interface RoomSummary {
  address: string;
  setId: number;
  entry: string;
  players: number;
  maxPlayers: number;
  startsAt: number;
  status: "open" | "running" | "finished" | "cancelled";
}

export interface ApiError {
  error: { code: string; message: string };
}
