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

/** CoinGecko attribution carried by every response with CoinGecko data (`ATTRIBUTION`). */
export interface Attribution {
  onchain: { text: string; href: string };
  api: { text: string; href: string };
}

/**
 * Where a number on an unrevealed card came from: the endpoint template and the window in words
 * relative to launch. No address, query or time (backend `publicSources`).
 */
export interface PublicSource {
  /** Card part the call fed: "price,volume,chart" | "trades" | "liquidity". */
  part: string;
  /** e.g. "/onchain/networks/solana/pools/{pool}/ohlcv/hour" */
  endpoint: string;
  window: string;
  provider: "GeckoTerminal (CoinGecko API)";
}

/** Where a number came from, exactly ("tap a number"). Only inside a `Reveal`. */
export interface Source {
  part: string;
  /** Exact request path with the pool address and window. */
  endpoint: string;
  /** Unix seconds; null when not recorded. */
  fetchedAt: number | null;
}

export interface DisguisedCard {
  setId: number;
  leafIndex: number;
  /** Display name such as "Token #4821": stable per (set, leaf), says nothing about the token. */
  alias: string;
  features: CardFeaturesV1;
  sources: PublicSource[];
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
  attribution: Attribution;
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
  /** The exact requests behind the card, now that the token is no longer disguised. */
  sources: Source[];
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
// GET  /v1/practice/next?set=1&exclude=1,2,3       → PracticeNextResponse          (random unseen leaf)
//        `set` defaults to the Practice set; 404 `no_cards` when every leaf is excluded.
// GET  /v1/cards/:setId/:leafIndex/hints[?deal=|room=] → HintsResponse             (no outcome)
//        Practice: any leaf. Quick: `deal` must hold the leaf, unpredicted. Royale: `room` must
//        be playing that leaf. 403 `not_in_play` otherwise.
// POST /v1/practice/predict { setId, leafIndex, side } → PredictResponse
//        Practice is offchain: the pick is not stored; the reveal comes back at once.
// GET  /v1/reveal/:setId/:leafIndex                → RevealResponse
//        Quick and Royale only after the settle / round reveal is onchain; 403 `not_revealed` before.
// GET  /v1/quick/deal/:dealAddress                 → DealResponse                  (drawn, unpredicted)
//        404 unknown deal or not a Quick set; 409 `not_drawn`; 410 `deal_expired`.
// GET  /v1/relay                                   → RelayInfo                     (fee payer to set)
// POST /v1/relay/quick/deal { tx }                  → RelayDealResponse
//        tx = [close_quick_deal (rent back to the relayer)]? + quick_request_deal, payer = relayer,
//        signed by the session key (or owner). The relayer then draws the cards (quick_draw).
// POST /v1/relay/quick { tx }                       → RelayPredictResponse
//        tx = quick_predict only, signed by the session key. The relayer lands it, then sends
//        quick_settle with the proof in a second tx (never before: the outcome would be signed by
//        the player). After it the reveal route answers 200.
//        Relay errors: 400 `bad_tx`; 403 `wrong_fee_payer` | `bad_signature` | `foreign_program` |
//        `unexpected_instruction` | `not_your_account` | `not_quick_set`; 409 `already_predicted` |
//        `in_flight` | `deal_not_open` | `last_deal_unplayed`; 422 `simulation_failed` (program error name in message);
//        429 `rate_limited` | `too_many_deals` | `too_many_skips`; 502 `send_failed` | `settle_failed` |
//        `deal_not_drawn` (the request landed; body also has `deal`, `signature`; send a deal request
//        again and the relayer finishes that deal instead); 503 `relayer_low_sol` | `no_proof` |
//        `rpc_busy` (Retry-After, Solana RPC rate limit; relay, rooms and faucet).
// POST /v1/relay/deposit { tx }                     → RelayDepositResponse
//        tx = deposit + set_session, signed by the wallet (owner), fee payer and rent payer =
//        relayer, owner token = the wallet's tUSDC ATA, which must already hold tUSDC (faucet).
//        For players with no SOL. One sponsored player-account creation per wallet ever; a few
//        sponsored deposits per wallet and per IP per day. The PlayerAccount rent goes back to the
//        relayer on close_player_account. Session expiry must be now + 60 s .. now + 7 days.
//        Errors as above plus 403 `no_tusdc` | `bad_session`; 409
//        `already_sponsored`; 429 `ip_limit` | `wallet_limit` | `daily_cap`.
// POST /v1/relay/session { tx }                     → RelaySessionResponse
//        tx = set_session only (plus compute budget), signed by the owner, fee payer = relayer
//        (slot left empty). Renews the session key of an existing PlayerAccount for a wallet with
//        no SOL and no tUSDC. Session expiry now + 60 s .. now + 7 days; the session key is
//        neither the owner nor the relayer. Priority fee cap as the deposit route. A few per wallet and per IP per UTC day.
//        Errors as above plus 403 `bad_session`; 404 `no_account`; 409 `in_flight` (same tx
//        twice); 429 `ip_limit` | `wallet_limit` | `daily_cap`.
// POST /v1/relay/withdraw { tx }                    → RelayWithdrawResponse
//        tx = withdraw only (plus compute budget), signed by the owner (never the session key),
//        fee payer = relayer (slot left empty). destination must be the owner's own tUSDC ATA for
//        the configured mint, and it must already exist (its creation is not sponsored).
//        0 < amount <= balance. Priority fee cap as the deposit route. A few per wallet and per
//        IP per UTC day. Errors as above plus 403 `bad_destination` | `bad_amount` |
//        `not_your_account`; 404 `no_account`; 409 `no_token_account` | `in_flight`; 429
//        `ip_limit` | `wallet_limit` | `daily_cap`.
// POST /v1/faucet { wallet }                        → FaucetResponse  (devnet tUSDC, creates the ATA)
//        One claim per wallet per cooldown and a few per IP per day; a double click gets the same
//        signature. Errors: 400 `bad_wallet`; 429 `cooldown` | `ip_limit` | `daily_cap`; 503 `not_devnet` |
//        `faucet_low_sol` (message links https://faucet.solana.com); 502 `send_failed`.
// GET  /v1/faucet/status?wallet=                   → FaucetStatusResponse
// GET  /v1/rooms                                   → RoomsResponse  (public rooms not ended, by start time)
// GET  /v1/rooms/code/:code                        → RoomResponse   (a private room by its code; 404 `no_room`)
// GET  /v1/rooms/:address                          → RoomResponse   (lobby and round state, from devnet)
// GET  /v1/rooms/:address/events                   → text/event-stream, event `room` = RoomState
//        sent on connect and on every change (players, phase, round); `ping` every 15 s.
// GET  /v1/rooms/:address/round                    → RoundResponse  (card only while picking / revealing)
// POST /v1/rooms/private { tx }                    → CreatePrivateRoomResponse
//        tx = create_private_room (room id ≥ 2^63, payer = relayer) + join_room of the same player
//        with cosigner = relayer, signed by the session key. The server makes the room code.
// POST /v1/rooms/:address/join { tx, code? }       → RoomTxResponse
//        tx = join_room signed by the session key; private rooms: `code`, and cosigner = relayer.
// POST /v1/rooms/:address/pick { tx, side, salt }  → RoomTxResponse
//        tx = royale_commit signed by the session key, commitment =
//        royaleCommitment(room.drawId, playerAccount, side, salt). The server keeps side + salt and
//        reveals the pick once the pick window closes (no second signature from the player).
//        Room errors: the relay errors plus 403 `wrong_code` | `commitment_mismatch` | `not_royale_set` |
//        `bad_room_id`; 404 `no_room`; 409 `not_open` | `not_picking`; 429 `too_many_rooms`.
// Admin (#25), Config.authority and wallets in Config.admins only. Every route but auth needs `Authorization: Bearer <token>`.
// POST /v1/admin/auth/challenge { wallet }          → AdminChallengeResponse (403 `not_admin`;
//        429 `rate_limited`: 10 per IP per 5 min; a wallet keeps its 5 newest open challenges)
// POST /v1/admin/auth/verify { wallet, message, signature (base58) } → AdminSessionResponse
//        401 `bad_challenge` | `bad_signature`; 403 `not_admin`. Sessions end when the wallet is
//        removed from Config.admins.
// POST /v1/admin/auth/logout (Bearer)               → { ok: true } (401 `unauthorized`)
// GET  /v1/admin/me | overview | rooms | sets | players?limit=1..200&offset=0..1000000 | log?limit=1..500
//        400 `bad_query` when limit / offset is not a whole number in range.
// POST /v1/admin/actions/:action { params }         → AdminPrepareResponse
//        action = schedule_room { entry, startTs, setId? } | set_royale_settings | set_pause { paused } |
//        update_config | set_card_set_stake { setId, stake } | fund_house { amount }; u64 values as
//        strings. `tx` is unsigned, fee payer = the admin: the admin's wallet signs and sends it.
//        update_config and set_card_set_stake: Config.authority only (403 `authority_only`).
//        400 `bad_params`; 404 `unknown_action`.
// POST /v1/admin/actions/:id/confirm { signature }  → AdminConfirmResponse
//        404 `no_prepared`; 409 `already_recorded` | `signature_used` | `not_found` (not confirmed
//        yet, retry); 422 `tx_mismatch` | `tx_too_old` (landed before the prepare). A confirmed schedule_room is handed to the room worker.
// GET  /v1/leaderboard?period=day|all&mode=all|quick|royale&day=YYYY-MM-DD&limit=1..100
//                                                  → LeaderboardResponse (default period=day, today UTC,
//        mode=all, limit=100). Only results recorded from devnet: Quick and Royale predictions and
//        Royale prizes; Practice is not stored. Ranked by points, then PnL. Cached 10 s.
//        400 `bad_query`.
// GET  /v1/players/:wallet/progress               → ProgressResponse (zeros for an unknown wallet;
//        400 `bad_wallet`; cached 5 s).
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

export interface RoomsResponse {
  rooms: RoomSummary[];
}

export interface RoomPlayer {
  playerAccount: string;
  /** Owner wallet; null until the server has read it. */
  wallet: string | null;
  alive: boolean;
  /** Current round: sealed pick sent / opened. */
  committed: boolean;
  revealed: boolean;
}

export interface RoomState {
  address: string;
  setId: number;
  entry: string;
  maxPlayers: number;
  startsAt: number;
  status: RoomSummary["status"];
  private: boolean;
  roundsMax: number;
  /** Rounds settled so far; the round in play is `round + 1`. */
  round: number;
  phase: RoundPhase;
  endsAt: number | null;
  /** `Room.drawId` of the current round, for `royaleCommitment` (u64 as a decimal string). */
  drawId: string;
  pot: string;
  /** What each survivor receives once finished ("0" before). */
  share: string;
  /**
   * Unix seconds when the worker draws the next round (ROOM_REVIEW_SECS after the last round
   * settled); null outside `AwaitingDraw` and before round 1. The draw is permissionless, so
   * it can happen earlier.
   */
  nextDrawAt: number | null;
  players: RoomPlayer[];
}

export interface RoomResponse {
  room: RoomState;
}

export interface CreatePrivateRoomResponse {
  room: string;
  /** Share this with friends; only its hash is stored. */
  code: string;
  signature: string;
}

export interface JoinRoomRequest {
  tx: string;
  code?: string;
}

export interface RoomPickRequest {
  tx: string;
  side: Side;
  /** The 32-byte salt of the commitment, hex. */
  salt: string;
}

export interface RoomTxResponse {
  signature: string;
}

export interface ApiError {
  error: { code: string; message: string };
}

export interface PracticeNextResponse {
  card: DisguisedCard;
  attribution: Attribution;
}

export interface PredictResponse {
  correct: boolean;
  reveal: Reveal;
  attribution: Attribution;
}

export interface RevealResponse {
  /** The card front as it was served in play: same object as the deal, round and Practice routes. */
  card: DisguisedCard;
  reveal: Reveal;
  attribution: Attribution;
}

export interface DealResponse {
  cards: DisguisedCard[];
  /** Unix seconds after which the undrawn cards count as skipped. */
  expiresAt: number;
  attribution: Attribution;
}

/** lobby → drawing → picking (until pickDeadline) → revealing (until revealDeadline) → … */
export type RoundPhase = "lobby" | "drawing" | "picking" | "revealing" | "finished" | "cancelled";

export interface RoundResponse {
  /** Rounds settled so far; the round in play is `round + 1`. */
  round: number;
  phase: RoundPhase;
  /** Unix seconds the phase ends (lobby: start time); null when it has no end. */
  endsAt: number | null;
  card: DisguisedCard | null;
  attribution: Attribution;
}

/** Base64 wire transaction, fee payer = `RelayInfo.relayer`, relayer signature left empty. */
export interface RelayRequest {
  tx: string;
}

export interface RelayInfo {
  relayer: string;
}

export interface RelayDealResponse {
  signature: string;
  drawSignature: string;
  deal: string;
  expiresAt: number;
}

export interface RelayPredictResponse {
  /** The quick_predict transaction. */
  signature: string;
  settleSignature: string;
  setId: number;
  leafIndex: number;
  correct: boolean;
  /** Credited to the internal balance by the settle, base units (0 when wrong). */
  credited: string;
}

export interface RelayDepositResponse {
  signature: string;
  playerAccount: string;
  /** True when this deposit created the PlayerAccount (rent paid by the relayer). */
  createdAccount: boolean;
}

export interface RelaySessionResponse {
  signature: string;
  playerAccount: string;
  /** The new session expiry, unix seconds. */
  expiry: number;
}

export interface RelayWithdrawResponse {
  signature: string;
  playerAccount: string;
  /** The owner's tUSDC account (ATA of the configured mint) that received the tUSDC. */
  destination: string;
  /** Base units. */
  amount: string;
}

export interface FaucetRequest {
  wallet: string;
}

export interface FaucetResponse {
  signature: string;
  /** tUSDC base units minted. */
  amount: string;
  nextClaimAt: number;
}

export interface FaucetStatusResponse {
  /** Null when the wallet can claim now. */
  nextClaimAt: number | null;
}

export interface AdminChallengeResponse {
  message: string;
  nonce: string;
  expiresAt: number;
}

export interface AdminSessionResponse {
  token: string;
  wallet: string;
  expiresAt: number;
}

export interface AdminPrepareResponse {
  id: number;
  action: string;
  params: Record<string, unknown>;
  /** Base64 wire transaction, unsigned, fee payer = the admin. */
  tx: string;
  simulation: { ok: true } | { ok: false; error: string };
}

export interface AdminConfirmResponse {
  id: number;
  status: "confirmed" | "failed";
  signature: string;
}

export type LeaderboardMode = "all" | "quick" | "royale";

/** One point per right pick (Quick or Royale). PnL in tUSDC base units (6 decimals), as a string. */
export interface ProgressStats {
  points: number;
  predictions: number;
  correct: number;
  /** correct / predictions, 4 decimals; null with no predictions. */
  accuracy: number | null;
  pnl: string;
}

export interface LeaderboardRow extends ProgressStats {
  rank: number;
  wallet: string;
}

export interface LeaderboardResponse {
  period: "day" | "all";
  mode: LeaderboardMode;
  /** The UTC day for period=day, else null. */
  day: string | null;
  rows: LeaderboardRow[];
  updatedAt: number;
}

export interface ProgressResponse {
  wallet: string;
  allTime: ProgressStats;
  /** Today, UTC. */
  today: ProgressStats;
  modes: { quick: ProgressStats; royale: ProgressStats };
  /** Right picks in a row, over Quick and Royale in settle order. */
  streak: { current: number; best: number };
  /** `won`: rooms that paid out more than the entry; a pot split by every player is a draw, not a win. */
  rooms: { played: number; won: number };
  /** All-time rank on the mode=all leaderboard; null with nothing recorded. */
  rank: number | null;
}
