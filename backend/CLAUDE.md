# backend/

Owner: Dimas. Node 24 + Hono + Zod. The only code that holds the CoinGecko key, the round
authority key and the sponsor key.

```sh
cp .env.example .env           # fill COINGECKO_API_KEY etc. Never commit .env
pnpm --filter @beagly/backend dev
pnpm --filter @beagly/backend test
```

## Responsibilities

| Part | Job |
| --- | --- |
| `src/coingecko/` | the only caller of CoinGecko (`cg()`); counts calls; never logs the key |
| Dataset pipeline | discover pools, build T0+24h cards and T0+7d (answer) / T0+30d outcomes, store in Postgres |
| Live recorder | `src/live/`: WebSocket `OnchainNewToken` → snapshot each pool at age 24h (holders, security, trades) → settle at 7d and 30d |
| Card API | serve disguised cards (no name, ticker, address, date, or any current value) |
| Card sets | build Practice / Quick / Royale sets + Merkle roots, publish through `@beagly/client` |
| Relayer | take a prediction signed by the player's session key, add `reveal_card` + proof, pay the fee; strict validation |
| Rooms | Battle Royale schedule from `RoyaleSettings`, private-room codes (co-sign `join_room`), lobby realtime, round worker |
| Admin API | Sign In With Solana for wallets on the onchain admin list; read views + prepare admin txs (the admin signs) |
| Detective | **no LLM**: rule- and statistics-based hints from revealed cards only, never the card in play; every number links to its source |

Owners: the data pipeline, RUG/RUN rule and Detective are Axel's; the server, database, relayer,
rooms, admin API and deploy are Dimas's. Game modes and formulas: `docs/design/game-modes.md`.

## CoinGecko facts we rely on (verified, see docs/research/)

- Discovery: `GET /onchain/pools/megafilter?networks=solana&pool_created_hour_min&_max&sort=pool_created_at_desc`.
  Every metric filter on megafilter uses **today's** values: filter only by age window and `dexes`.
- History: `pools/{pool}/ohlcv/{timeframe}` back to the launch minute (always pass
  `before_timestamp`, `limit` ≤ 1000); `pools/{pool}/trades/range` (any past window ≤ 30 days,
  300/page, cursor). Dead pools still return data.
- **Snapshot only (never on a card for an old token)**: reserve/liquidity, fdv, tx/volume
  buckets, token info security (mint/freeze, GT score), top holders, top traders, wallet PnL.
- `liquidity_events` only for PumpSwap and Meteora DAMM v2, since May 2026.
- Analyst plan until 31 Dec 2026: 500 RPM, 500k calls. 1 credit per successful call.
- **Storage terms**: CoinGecko discourages storing data; cached data must be refreshed at least
  every 24h, encrypted, and deleted if access ends. Do not build a permanent store until the team
  has CoinGecko's answer (see docs/research/hackathon-rules-attribution.md §4).

## Dataset pipeline (`src/data/`, schema `dataset`)

Plain SQL migrations in `migrations/` run in `DATASET_SCHEMA` (default `dataset`) via
search_path. Every step is idempotent and resumable; every CoinGecko attempt is written to
`dataset.api_calls` (endpoint, path without key, status, ms, credits), and the client stops at
`DATA_MAX_CALLS` total. From a worktree, point at the main checkout's env file with
`BEAGLY_ENV_FILE=/path/to/backend/.env`.

```sh
pnpm --filter @beagly/backend data:migrate
pnpm --filter @beagly/backend data:collect --target 1000   # discover → screen → build → trades → liquidity → build
pnpm --filter @beagly/backend data:discover --dex pumpswap --windows 10 --per-window 8 [--window-hours 168 --page 2 --weeks 2026-10-05]
pnpm --filter @beagly/backend data:screen --limit 200       # hourly OHLCV, launchpad migration follow-up
pnpm --filter @beagly/backend data:build                    # cards + R7v1/R6v1 outcomes, no API calls
pnpm --filter @beagly/backend data:trades --limit 100       # 4 × 6h slices of trades/range
pnpm --filter @beagly/backend data:liquidity --limit 100    # LP removes, PumpSwap / DAMM v2
pnpm --filter @beagly/backend data:sets --plan practice:600,royale:400,quick:1200   # preferred: one per-venue split, refuses a venue gap > 15 points
pnpm --filter @beagly/backend data:sets --kind practice --size 200 [--rug-share 0.5] [--rule R6v1]
pnpm --filter @beagly/backend data:signal [--out /tmp/signal.json]
pnpm --filter @beagly/backend data:horizons            # 3–30 day horizon study, no API calls
pnpm --filter @beagly/backend data:inventory [--since ISO] [--rule R6v1]   # read-only card supply + runway, exit 2 on WARN
pnpm --filter @beagly/backend test               # unit (fixtures, no key)
pnpm --filter @beagly/backend test:integration   # local Postgres + a few live calls
pnpm --filter @beagly/backend test:e2e           # 5 pools end to end in dataset_e2e (~35 calls)
```

| Table | Holds |
| --- | --- |
| `api_calls` | every request attempt: run, task, endpoint, path, status, ms, credits |
| `discovery_pages`, `pools` | megafilter pages fetched; sampled pools with T0, launch week, today's values (reveal-only) |
| `token_info` | launchpad migration destination (only `launchpad_details` kept) |
| `ohlcv_fetches`, `ohlcv_hourly` | hourly candles per card pool (own series + migration destination) |
| `trades_24h_features` | trade features over [T0, T0+24h), sampled as 4 × 6h slices of ≤ 300 |
| `liquidity_fetches`, `liquidity_events` | LP removes between T0 and T0+30d |
| `cards` | leak-checked T0+24h features, canonical snapshot bytes + sha256, sources (full request path + fetch time: **reveal-only**, see below) |
| `outcomes` | label per rule version with the metrics it came from |
| `card_sets`, `card_set_leaves` | sets with Merkle root; per leaf: meta, salt, leaf hash, proof |

**Card inventory (`src/data/inventory.ts`).** For each published set: DB `leaf_count` vs the devnet
`CardSet` (`leaf_count`, `used_count`, `draw_nonce`, `published_at`, read by raw offsets), remaining
and days left at the rate since `--since` (default: earliest publish; `used_count` is cumulative, so
a later `--since` overstates the rate). Practice is reusable; the Daily set (`DAILY_SET_ID`, default 4)
counts days with the `src/actions/source.ts` mapping. Spare supply = qualifying cards with an outcome
whose pool and token are in no set, one per token, and the 50:50 capacity `2 × min(RUG, RUN)`; plus
live-recorder stages. WARN when remaining < 20% or < 3 days left. Env: `DATABASE_URL` (default local),
`BEAGLY_DB_SCHEMA`, `BEAGLY_RPC` (default devnet), `BEAGLY_PROGRAM_ID`. Table on stderr, JSON on stdout.

**Card sources before the reveal (#69).** `cards.sources[].endpoint` is the exact request path, with the
pool address and `before_timestamp` / `from` / `to`; with `fetched_at` it names the token and dates
its launch. Serve it only after the reveal. Before the reveal serve `publicSources(sources)`
(`src/data/sources.ts`): part, endpoint template (`/onchain/networks/solana/pools/{pool}/ohlcv/hour`),
the window in words relative to launch, and the provider. `assertPublicSource` only accepts fixed
texts and known path words, so no value from the data can pass. Tested over every card in the
published sets (`test/integration/public-sources.test.ts`).

## Game schema (`migrations/game/`, schema `GAME_SCHEMA`, issue #21)

Game server state, apart from the CoinGecko data. A card is only `(set_id, leaf_index)` here: no
token identity, no price, no source. Onchain accounts are the truth; a row records what the backend
saw confirmed onchain. `pnpm --filter @beagly/backend game:migrate` (idempotent, same runner as the
dataset; the dataset runner never reads the `game/` folder).

| Issue #21 name | Where |
| --- | --- |
| `tokens` | `dataset.pools` (identity, today's values: reveal-only) |
| `snapshots` | `dataset.cards` (T0+24h features, `sources` per part) and `dataset.live_snapshots` |
| `outcomes` | `dataset.outcomes` (`rule_version`) |
| `card_sets` | `dataset.card_sets` + `card_set_leaves` (salt, leaf hash, proof) |
| `players` | `game.players`: wallet → `PlayerAccount` PDA |
| `deals` | `game.deals`: Quick deals (`QuickDeal` PDA, stake, drawn leaves, expiry) |
| `rooms` | `game.rooms` (private rooms keep only `code_hash`, sha256 hex; `finished_at` set iff finished) + `game.room_players` |
| (picks) | `game.predictions`: one settled Quick / Royale pick per wallet and card, side and outcome (1 = RUG) |
| (reveals) | `game.revealed_leaves`: answers made public by a confirmed tx; the only gate for a Quick / Royale reveal and the per-leaf `revealedAt` for the Detective |
| `admin_log` | `game.admin_log`: append-only (a trigger refuses UPDATE / DELETE); `prepared` then `confirmed` / `failed` rows |
| (faucet) | `game.faucet_claims`: one row per tUSDC faucet claim (wallet, IP, signature, `pending` / `confirmed` / `failed`) |
| (sponsor) | `game.sponsored_deposits`: one row per relayed deposit (wallet, IP, amount, `creates_account`, signature, status); at most one live creation per wallet (partial unique index) |
| (sponsor) | `game.sponsored_sessions`: one row per relayed session renewal (wallet, IP, signature, status) |
| (sponsor) | `game.sponsored_withdrawals`: one row per relayed withdraw (wallet, IP, signature, status) |
| `leaderboard` | `game.leaderboard`: view per mode, wallet and UTC day: picks and correct from `predictions`; PnL in base units from Quick `payout - stake` and, for finished rooms, Royale `room_players.payout - entry` on the day the room finished (cancelled rooms refund, PnL 0) |

Encryption at rest comes from the managed Postgres host (D7); local Postgres is not encrypted. Test:
`test/integration/game-schema.test.ts` (throwaway schema; also checks no CoinGecko or identity column).

## Card API (`src/api/`, issue #22)

Mounted in `src/index.ts` under `/v1` when `DATABASE_URL` is set (read-only connections to the
dataset and game schemas; devnet reads through `rpcChainReader`). Types: `packages/shared/src/api.ts`.

| Route | Gate |
| --- | --- |
| `GET /v1/practice/next?set=&exclude=` | Practice set (`PRACTICE_SET_ID`, default 1), random leaf not excluded |
| `POST /v1/practice/predict` | Practice set; returns the reveal at once (the pick is not stored) |
| `GET /v1/reveal/:setId/:leaf` | Practice: any leaf. Quick / Royale: only with a `game.revealed_leaves` row whose `revealed_at <= now` (403 `not_revealed`) |
| `GET /v1/quick/deal/:deal` | `QuickDeal` on devnet, owned by the program, on a published Quick set, `Dealt`, not expired; only unpredicted leaves |
| `GET /v1/rooms/:room/round` | `Room` on a Royale set; the card only while `Picking` (phase `picking`, then `revealing` after `pickDeadline`) |
| `GET /v1/cards/:setId/:leaf/hints` | Practice: any leaf. Quick: `?deal=` holding the leaf unpredicted. Royale: `?room=` playing the leaf |

- **Sets served**: published sets only, never the Daily Challenge set (`DAILY_SET_ID`, the one `dbDailySource` plays; the server refuses to start without it when `DATABASE_URL` is set, or when it equals `PRACTICE_SET_ID`). Every route answers 404 for it.
- **Limits**: `CHAIN_READS_PER_IP_PER_MINUTE` (default 300) on the routes that read devnet (`quick/deal`, `rooms/round`, hints with `?deal=` / `?room=`), 429 `rate_limited`. A `QuickDeal` / `Room` is decoded only when the account is owned by the program, carries the account discriminator and has the full size; anything else is 404. Every `/v1` body is capped at 16 KB (`src/http.ts`), 413 `payload_too_large`.
- **Before the reveal** a card is `cards.features` (leak-checked at build), `publicSources(cards.sources)`, and an alias `Token #NNNN` from `sha256(set|leaf)`. Each card is checked again before it is cached (`assertNoIdentity`): the pool, mint or T0 anywhere in its JSON throws; the symbol or pool name throws when it is a string value or a whole word in one, skipping keys and the fixed texts (`alias`, `venue`, `part`, `endpoint`, `window`, `provider`), so a symbol like `ray` no longer trips on `raydium`.
- **The reveal** adds identity and links (rule 4), the chart from the launch hour to T0+7d (`chartToAnswer`) and T0+7d to T0+30d (`chartAfter`), indexed to the outcome's `p0` = 100 (live cards: `live_outcomes.series`), the rule inputs, the exact sources, the Detective clues, and the leaf + proof + root + `CardSet` PDA + publish tx.
- **Caches**: sets 60 s; card and reveal bodies per leaf for the process life (the data is frozen once a set is built); Detective history: the Practice set once, `revealed_leaves` every 30 s; room reads 1 s.
- Tests: `test/integration/card-api.test.ts` (seeded through the real `buildCards` + `createCardSet`, fake chain reader): banned keys and identity values in every pre-reveal response, byte-identical responses after flipping the answers of the cards in play, proof recomputed to the root, all gates. `src/api/reveal.test.ts`: chart split, alias, identity check.

## Relayer (`src/relay/`, issue #23)

Pays the SOL fees of Quick player transactions so a player needs no SOL after the deposit. Mounted
when `DATABASE_URL` and `RELAYER_SECRET_KEY` (Config.relayer, JSON 64 bytes, read only in
`src/env.ts`) are set. The client builds the tx with `GET /v1/relay` → `relayer` as fee payer,
signs it with the session key and leaves the relayer signature empty.

| Route | Accepts | Then the relayer |
| --- | --- | --- |
| `POST /v1/relay/quick/deal { tx }` | `[close_quick_deal]? + quick_request_deal`, payer and rent payer = relayer | waits for the seed slot, sends `quick_draw`, writes `players` + `deals` |
| `POST /v1/relay/quick { tx }` | `quick_predict` only | lands it, then sends `quick_settle` with the proof from `card_set_leaves` in a second tx, writes `predictions` + `revealed_leaves` (opens the reveal gate) |
| `POST /v1/relay/deposit { tx }` | `deposit` + `set_session`, signed by the owner, payer = relayer, owner token = the owner's tUSDC ATA | lands it (pays the fee, and the PlayerAccount rent on the first deposit), writes `sponsored_deposits` + `players` |
| `POST /v1/relay/session { tx }` | `set_session` only, signed by the owner of an existing PlayerAccount, payer = relayer | lands it (fee ~5,000 lamports plus the priority fee, up to the deposit cap), writes `sponsored_sessions`; answers `{ signature, playerAccount, expiry }` |
| `POST /v1/relay/withdraw { tx }` | `withdraw` only, signed by the owner (never the session key), payer = relayer, destination = the owner's existing tUSDC ATA | lands it (fee ~5,000 lamports plus the priority fee, up to the deposit cap), writes `sponsored_withdrawals`; answers `{ signature, playerAccount, destination, amount }` |

- **Two transactions, not one.** Predict and settle cannot share a tx: the session key would sign
  the outcome and proof, so the player would see the answer before committing. If the settle never
  lands, `quick_claim_timeout` pays the player (game-modes §4).
- **Before signing** (`validate.ts`, `quick.ts`): base64 wire tx ≤ 1232 bytes, no lookup tables,
  blockhash lifetime, fee payer = relayer with an empty slot, every other signature verified,
  compute budget only (limit ≤ 400k, priority fee ≤ 10,000 lamports; sponsored deposit, session and withdraw
  `RELAY_DEPOSIT_MAX_PRIORITY_LAMPORTS`, default 200,000), every other instruction in the
  Beagly program and byte-equal (accounts, roles, data) to the one we rebuild with Codama from
  on-chain state: `Config.houseToken`, `PlayerAccount` (signer = owner or session key, PDA of owner),
  the next `QuickDeal` PDA, a published Quick set from `card_sets`. Then a `sigVerify` simulation;
  any program error → 422 with its name. The relayer never signs a tx it has not rebuilt.
- **Limits**: `RELAY_PER_IP_PER_MINUTE` (default 120) before anything else; `RELAY_PER_MINUTE` per
  player account (default 30), counted only after the signer is proven to own the account, so nobody
  can use up another player's budget; `RELAY_MAX_OPEN_DEALS` (default 2, from
  `PlayerAccount.openDeals`). Against empty-deal loops (each draw burns cards of the whole set and
  relayer SOL): no new deal while the player's last deal is unexpired and has no prediction (409
  `last_deal_unplayed`), and at most `RELAY_MAX_SKIPPED_PER_HOUR` (default 10) dealt-but-unpredicted
  cards per player per hour, counting the new request (429 `too_many_skips`). One in-flight request
  per deal card; refuses with
  503 `relayer_low_sol` below `RELAYER_MIN_SOL` (default 0.05). A predict is refused (503 `no_proof`)
  when its leaf is missing from `card_set_leaves`, so we never land a prediction we cannot settle.
  Counters are in memory (one process).
- **Settle sweeper** (`sweeper.ts`): `quick_predict`, `quick_request_deal` and `quick_draw` need no
  relayer, and `quick_claim_timeout` pays an unsettled prediction as right after 300 s. So every
  5 s (`SWEEPER_INTERVAL_MS`) the API process reads all `QuickDeal` accounts (`getProgramAccounts`,
  size + discriminator filter) and settles each predicted, unsettled card through the relayer's
  own settle path (same proof, same DB writes), relayed or not; the first scan runs at boot, so
  cards left by a 502 or a dead process are caught. It shares the relayer's per-card lock (no
  double settle in this process), checks `settledMask` before each send and backs off per card up
  to 30 s. On with the relayer; `SWEEPER=0` turns it off. `SWEEPER_INTERVAL_MS` is 1,000 to 60,000;
  after a 429 scan the pause doubles up to 30 s (never longer than the interval allows), logged
  once per backoff and once on recovery. `GET /v1/health/sweeper`: last scan, outstanding count,
  oldest pending age, `consecutiveFailures`, `lastGoodScanAgeSecs`; 503 when the last good scan is
  older than 60 s (two intervals if longer) or a card has waited over 120 s for its settle. Axel's
  standalone `contract/scripts/devnet-settle-sweeper.ts` (#85) is the same scan, run from outside.
- **Sponsored deposit** (`deposit.ts`, for players with 0 SOL, since the public devnet SOL faucet
  is closed): exactly `deposit` then `set_session`, rebuilt from `Config` (mint, pool token) and the
  owner's ATA and byte-matched; the relayer is never the owner or the session key; the session
  must expire between now + 60 s and now + 7 days (403 `bad_session`, so it cannot expire between
  the simulation and the landing, which would cost a fee for nothing); a compute unit
  price needs a compute unit limit (all relay routes). Solflare raises the priority fee before
  signing, so this route (and the session route) allows up to `RELAY_DEPOSIT_MAX_PRIORITY_LAMPORTS` (200,000; worst
  case per day = cap × (`RELAY_DEPOSIT_MAX_PER_DAY` + `RELAY_DEPOSIT_MAX_TOPUPS_PER_DAY`), 0.26 SOL
  at the defaults). Sponsored only when the ATA already holds
  tUSDC (403 `no_tusdc`). Under one advisory lock (`beagly:relay-deposit`), like the faucet, the
  limits are recounted from `game.sponsored_deposits` before the `pending` row and the send: one
  account creation per wallet ever (409 `already_sponsored`, also after a close), at most
  `RELAY_DEPOSIT_WALLET_MAX_PER_DAY` (3) and `RELAY_DEPOSIT_IP_MAX_PER_DAY` (10) sponsored txs,
  `RELAY_DEPOSIT_MAX_PER_DAY` (300) creations in total, and the SOL reserve plus one account rent per
  open creation, and `RELAY_DEPOSIT_MAX_TOPUPS_PER_DAY` (1000) top-ups in total (429 `daily_cap`).
  Statuses, only from what is certain: `rejected` (never landed, nothing paid) is the only one that
  does not count, set when `cosign` refused before sending (simulation, no SOL; `RelayError.stage`
  `unsent`) or when reconcile sees no status after the block height passed the row's
  `last_valid_block_height` (height at reservation + 150, an upper bound of the client blockhash's
  life). `failed` (landed with a program error, fee paid; `stage` `landed`, no second read) counts
  toward every limit except the one-creation rule. Anything else (timeout, RPC error) is `unknown`
  and counts. `pending` / `unknown` rows are reconciled from the chain at most every 30 s; an RPC
  error leaves the row as it is; `confirmed` also writes `players`. A double submit by one wallet shares the in-flight result. The rent returns to the relayer
  on `close_player_account` (`rent_payer` = relayer).
- **Sponsored session renewal** (`session.ts`): a player whose SOL and tUSDC are all in the
  PlayerAccount cannot use the deposit route (403 `no_tusdc`; the program refuses a deposit of 0),
  so this route relays exactly one `set_session` (plus compute budget), rebuilt and byte-matched,
  with the deposit priority cap `RELAY_DEPOSIT_MAX_PRIORITY_LAMPORTS` (200,000), since the owner's
  wallet signs it and Solflare raises the fee (measured 30,000). Same session rules as the deposit
  (`checkSession`: relayer neither owner nor session key, session key not the owner, expiry now +
  60 s .. 7 days, 403 `bad_session`). The PlayerAccount must exist (404 `no_account`) and belong
  to the Beagly program (403 `not_your_account`). Under the advisory lock `beagly:relay-session`
  the limits are recounted from `game.sponsored_sessions` for the current UTC day:
  `RELAY_SESSION_WALLET_MAX_PER_DAY` (3, 429 `wallet_limit`), `RELAY_SESSION_IP_MAX_PER_DAY` (10,
  `ip_limit`), `RELAY_SESSION_MAX_PER_DAY` (1000, `daily_cap`; worst case per day = (5,000 +
  `RELAY_DEPOSIT_MAX_PRIORITY_LAMPORTS`) × `RELAY_SESSION_MAX_PER_DAY`, ~0.2 SOL at the defaults). Same
  send path and statuses as the deposit (`rejected` does not count); no reconcile, so a `pending`
  or `unknown` row keeps counting until the day ends. The same tx twice: 409 `in_flight`.
- **Sponsored withdraw** (`withdraw.ts`): a player with 0 SOL can still take tUSDC out. Exactly
  one `withdraw` (plus compute budget), signed by the owner (the program derives the PDA from the
  signer, so a session key can only reach its own, missing, PlayerAccount: 404), rebuilt with
  Codama and byte-matched. The destination must equal the owner's ATA for `Config.mint` (derived
  here, 403 `bad_destination` otherwise; the program alone would accept any token account of the
  mint), and that ATA must already exist (409 `no_token_account`: its rent is not sponsored; the
  faucet creates it). 0 < amount <= PlayerAccount balance (403 `bad_amount`), PlayerAccount as the
  session route (404 `no_account`, 403 `not_your_account`). Same priority cap as the deposit (Solflare).
  Under the advisory lock `beagly:relay-withdraw`, from `game.sponsored_withdrawals` per UTC day:
  `RELAY_WITHDRAW_WALLET_MAX_PER_DAY` (3), `RELAY_WITHDRAW_IP_MAX_PER_DAY` (10),
  `RELAY_WITHDRAW_MAX_PER_DAY` (1000; worst case ~0.2 SOL per day at the defaults); same 429 codes,
  statuses and 409 `in_flight` as the session route.
- **RPC rate limits (429)**: `SOLANA_RPC_URL` sends and confirms txs (relayer, faucet, rooms);
  `SOLANA_SCAN_RPC_URL` (optional, defaults to `SOLANA_RPC_URL`) serves the polling reads: sweeper
  scan, room worker reads, card and chain read routes, Blink reads. The transport retries a call at
  most twice (≤ 1.8 s; scans once). A 429 is never retried again by the relayer: relay, faucet and
  room routes answer 503 `rpc_busy` with `Retry-After: 5`, and a relayer or faucet tx whose every
  send was refused with 429 for 8 s is given up as `rpc_busy` (it cannot land; a faucet claim is
  marked `failed`); the room service (join, pick, private room) does the same. The room worker's
  own txs keep waiting out their confirm timeout (lost-tx rule below).
- **A deal request that landed is never answered "try again"**: if anything after `quick_request_deal`
  lands fails (a 429 on the read, the slot wait or the draw), the reply is 502 `deal_not_drawn` with
  `deal` and `signature`, and the row is recorded. The next deal request from that player finishes
  the undrawn deal (draw + record) instead of sending its own tx, while its seed slot is still in
  SlotHashes (512 slots), so no orphan deal holds one of the open-deal slots.
- Royale `royale_commit` / `royale_reveal_pick` relaying belongs to the room service below.
- Tests: `src/relay/*.test.ts` (shape, signatures, foreign programs, role/data tampering, sweeper
  backoff and health); `test/integration/sweeper.test.ts` (Surfpool: a wrong guess sent around the
  relayer is paid by timeout without the sweeper and refused `AlreadySettled` with it; race with a
  relayed predict; boot sweep);
  `test/integration/relayer.test.ts` on an embedded Surfpool surfnet running
  `contract/target/deploy/beagly.so` (skipped without it; on a box without Anchor dump the devnet
  program: ProgramData bytes after offset 45); `pnpm --filter @beagly/backend load:relayer`
  (`RELAY_LOAD_PLAYERS`, default 32): N players request deals and swipe in parallel.
  Sponsored deposit: `src/relay/deposit.test.ts` (shape, relayer as owner/session, foreign mint /
  token / payer), `src/relay/priority.test.ts` (deposit, session and withdraw vs other routes' priority cap),
  `test/integration/relay-deposit.test.ts` (Surfpool: 0-SOL wallet, smuggled
  instructions, foreign token account, empty ATA, parallel creations from one IP, double submit,
  second sponsorship after close, wallet limit), `pnpm --filter @beagly/backend load:deposit`.
  Sponsored session: `src/relay/session.test.ts` (fake RPC and game table: happy path, smuggled
  instructions, relayer / owner as session key, expiry range, missing account, filled relayer
  slot, wallet / IP / global limits, double submit), `test/integration/relay-session.test.ts`
  (Surfpool: renew with 0 SOL and 0 tUSDC, relayer as session key, smuggled instructions, missing
  account, wallet limit).
  Sponsored withdraw: `src/relay/withdraw.test.ts` (fake RPC and game table: happy path, foreign
  destination / mint / pool, session key signing, smuggled instructions, relayer as owner, filled
  relayer slot, missing account or ATA, amount, priority cap, limits, double submit),
  `test/integration/relay-withdraw.test.ts` (Surfpool: withdraw with 0 SOL, foreign destination,
  session key as signer, smuggled instruction, missing ATA, wallet limit).

## tUSDC faucet (`src/faucet/`, issue #57)

Devnet tUSDC for new players without leaving the app. Mounted when `DATABASE_URL` and
`FAUCET_SECRET_KEY` (the tUSDC mint authority `7aNx…`, JSON 64 bytes, read only in `src/env.ts`)
are set. The faucet key signs `create_associated_token_account_idempotent` + `mint_to` and pays the
fee and the ATA rent itself.

- `POST /v1/faucet { wallet }` → `{ signature, amount, nextClaimAt }`; `GET /v1/faucet/status?wallet=`
  → `{ nextClaimAt | null }`. Amount `FAUCET_AMOUNT` (100 tUSDC), cooldown `FAUCET_COOLDOWN_HOURS`
  (24), `FAUCET_IP_MAX_PER_DAY` (5) claims per IP (`clientIp`: the `X-Forwarded-For` entry the outermost trusted proxy added,
  `TRUSTED_PROXY_HOPS`, default 1 = Caddy on the same host with the API bound to 127.0.0.1; 0 = no
  proxy, socket address. A wrong value lets clients pick their own IP).
- Every claim is reserved under one Postgres advisory lock (`beagly:faucet`): the tx is built,
  signed and simulated first, then inside the locked transaction the wallet cooldown, the per-IP
  count, the global `FAUCET_MAX_PER_DAY` (300) and the SOL reserve (`FAUCET_MIN_SOL` 0.1 plus one ATA
  rent per claim still open) are recounted, and only then the `pending` row is inserted and the tx
  sent. Parallel requests cannot all see count 0. A double click also shares the in-flight claim.
- Claims live in `game.faucet_claims`: `pending` → `confirmed` | `failed` | `unknown`. `failed` only
  once the blockhash has expired without the tx (it does not count); `unknown` when confirmation timed
  out while it might still land (it counts toward every limit).
- Refused wallets: the faucet key, the mint, the token / Token-2022 / ATA / system / Beagly programs,
  and any off-curve address (PDAs). `FAUCET_AMOUNT` is capped at 1000 tUSDC.
- Refuses with 503 `not_devnet` unless the RPC genesis hash is devnet's, and 503 `faucet_low_sol`
  (message links https://faucet.solana.com) below the reserve. The balance in the admin API is for #25.
- No SOL drip: the issue's optional item is not built; the error links the Solana faucet.
- Tests: `test/integration/faucet.test.ts` (Surfpool: fresh ATA, cooldown, double click, IP limit,
  bad wallet, not devnet, no SOL), `src/faucet/ip.test.ts`, `pnpm --filter @beagly/backend load:faucet`.

## Battle Royale rooms (`src/rooms/`, issue #24)

Mounted with the relayer (same `RELAYER_SECRET_KEY`, which pays every room fee); needs
`ROOM_CODE_SECRET` (32 bytes hex). The round worker
runs in the same process (`ROOMS_WORKER=on`, one process only). Types in `packages/shared/src/api.ts`.

| Route | Accepts | Then |
| --- | --- | --- |
| `GET /v1/rooms` | | public rooms not ended, from `game.rooms` |
| `GET /v1/rooms/code/:code` | 6-char code (30 per IP per minute) | the private room's `RoomState` |
| `GET /v1/rooms/:address` · `/events` | | `RoomState` from devnet (cached 1 s); SSE sends it on connect and on every change, `ping` every 15 s, ends with the room or when its account is gone (≤ 8 streams per IP, 1,000 total, 2 h) |
| `POST /v1/rooms/private { tx }` | `create_private_room` (id ≥ 2^63, payer = relayer, a published Royale set, start ≤ 60 min) + `join_room` of the same player, cosigner = relayer | the server makes the code; only `HMAC(ROOM_CODE_SECRET, code)` is stored |
| `POST /v1/rooms/:address/join { tx, code? }` | `join_room`; private: right code and cosigner = relayer; public: no cosigner | `players`, `room_players` |
| `POST /v1/rooms/:address/pick { tx, side, salt }` | `royale_commit` whose commitment = `royaleCommitment(drawId, playerAccount, side, salt)` | stores side + salt in `room_picks`, lands the commit (the row is dropped if it does not land); the worker reveals it |

- **Validation** is the relayer's (`decodeRelayTx` + `matchInstructions`): every instruction rebuilt
  with Codama and byte-equal, signer = owner or session key of the account (checked before the
  per-player limit), sigVerify simulation. Against rent drain: one waiting private room per player,
  `ROOMS_PRIVATE_MAX_OPEN` (50) in total (checked under the creator's lock), creator must join
  (entry from balance), an id already in `game.rooms` (even a closed room) is refused.
- **Room ids**: public < 2^63 (random 63-bit), private >= 2^63; the program enforces the split
  (`RoomIdOutOfRange`, mapped to 403 `bad_room_id`).
- **Lost tx**: a sent tx is called lost only after the confirm timeout and once its blockhash has
  expired (`isBlockhashValid`, hard stop 5 min later), so rows deleted on failure never orphan a
  tx that lands late.
- **Worker** (`worker.ts`, idle tick `ROOMS_TICK_MS`, default 5 s; `ROOMS_URGENT_TICK_MS`, default
  1 s, whatever `ROOMS_TICK_MS` is, while any room is `AwaitingDraw` / `Picking`, `Open` within 15 s
  of its start, or still busy with a step, since pick and reveal windows are 15 s and an unrevealed
  pick counts as wrong; after a 429 the tick doubles, up to 3 s with an urgent room and 30 s
  otherwise, logged once): for every room in `game.rooms` with `closed_at`
  null it reads the `Room` and the Clock sysvar and takes one step from `step.ts` (pure, mirrors the
  program): start or cancel at the start time; draw after the seed slot; reveal the picks it holds once
  the pick window closes or every alive player committed, and only picks whose hash equals the
  onchain `commits[i]` (a failed batch falls back to one reveal per player, so one bad pick cannot
  block the others); settle with the proof from
  `card_set_leaves`; cancel when stuck; claim for every player; `close_room` (rent to its payer).
  Rooms not in `game.rooms` (e.g. `devnet:smoke`) are left alone.
  A row whose `Room` account is missing is marked closed only after `GONE_GRACE_SECS` (120 s):
  `POST /v1/rooms/private` inserts the row before the create tx confirms, and closing it earlier
  left a real room unmanaged (join 404, entry held until a manual fix, 16 Dec).
- **Review pause** (`ROOM_REVIEW_SECS`, 0..30, default 10): after a settled round (`Room.round` >= 1,
  rounds settled so far) the worker draws only once `now >= queuedAt + ROOM_REVIEW_SECS` (and the
  slot is past `seed_slot`), so players can read the result before the next 15 s pick window.
  `queuedAt = deadline - stuck_timeout_secs` (`queue_draw` sets `deadline = now +
  stuck_timeout_secs`), no extra state. Round 1 is not delayed; 0 draws as before. Capped at 30 s:
  `royale_draw` reads `seed_slot` from SlotHashes (512 slots, ~3 min), so a long wait makes the draw
  fail, and the program enforces `stuck_timeout_secs >= pick + reveal + 60`, so the pause can never
  make a room cancellable. `RoomState.nextDrawAt` = that time, null outside `AwaitingDraw` or before
  round 1. `royale_draw` is permissionless: the pause is a worker convention only; an early draw by
  anyone moves the room to `Picking` and `nextDrawAt` becomes null. The urgent 1 s tick covers it.
- **Settle and the reveal gate**: the settle tx is signed first and its signature written to
  `room_rounds` as `pending`; once the room's round has moved on and that signature is confirmed, one
  DB transaction writes `revealed_leaves`, `predictions` (alive players with a revealed pick) and
  `room_players.eliminated_round`, and marks the round `confirmed`. Finished rooms set
  `room_players.payout` (share or 0), cancelled rooms the refunded entry. Every step is derived from
  chain state + DB, so a restart resumes; every tx is logged as `rooms <room> <step>: <signature>`.
- **Schedule**: with `SCHEDULER_SECRET_KEY` (an admin in `Config.admins`, not the relayer), one upcoming
  public room per entry in `ROOMS_SCHEDULE_ENTRIES` (tUSDC, default 1) every `ROOMS_SCHEDULE_MINUTES`
  (10), within `RoyaleSettings` (allowed entries, lead) and at least 5 minutes ahead, random id. If
  `schedule_room` fails, the row stays only if the account is our public room. The scheduler pays the rent and gets it back on close. Not an admin =
  scheduling off (logged).
- Tests: `src/rooms/{step,schedule}.test.ts`; `test/integration/rooms.test.ts` (Surfpool: schedule,
  private code, attacks incl. the failed-pick reveal block, a full room with a worker restart, reveal gate, refunds, SSE);
  `pnpm --filter @beagly/backend load:rooms`; devnet proof `test/devnet/rooms.devnet.ts [--public | --drain]`
  (3 throwaway players, the relayer pays, cashes out at the end; dataset read-only via
  `DATASET_DATABASE_URL`, game rows in a throwaway schema).

## Admin API (`src/admin/`, issue #25)

- Sign In With Solana (`auth.ts`): challenge only for `Config.authority` and wallets in
  `Config.admins` (cached 30 s),
  one-use nonce, 5 min challenge, 12 h in-memory session that ends when the wallet leaves the list.
  Limits are per IP (10 challenges per 5 min) and per wallet (5 newest open), never global.
  Sessions are kept by sha256 of the token; `POST /v1/admin/auth/logout` ends one.
  Domain and URI come from `ADMIN_ORIGIN` (default `FRONTEND_ORIGIN`).
- Reads (`service.ts`): overview (cached 5 s) = HouseVault counters, house token balance,
  PnL = balance - total_funded + total_withdrawn, Config, RoyaleSettings, SOL of the relayer, faucet
  and scheduler (public keys only); rooms from `game.rooms`; sets from `card_sets` + onchain
  `used_count` (Quick cards left); players with all-time stats from the `leaderboard` view; `admin_log`.
- Actions are never signed by the server. `prepare` rebuilds the instruction with Codama, simulates it,
  logs a `prepared` row with the exact instruction bytes and returns the unsigned tx (fee payer = the
  admin). `confirm` reads the tx from the chain and logs `confirmed` / `failed` only if the admin
  signed it, it holds every prepared instruction byte-equal and no other Beagly instruction, and it
  landed after the slot seen at prepare. One signature confirms one prepared id (unique indexes in
  `0007_admin_confirm.sql`). A
  confirmed `schedule_room` (random public id below 2^63) goes into `game.rooms` so the worker runs
  it. `update_config` and `set_card_set_stake` are prepared only for `Config.authority` (403
  `authority_only`), as the program requires since #89.
- Tests: `src/admin/auth.test.ts`, `test/integration/admin.test.ts` (Surfpool), `pnpm --filter
  @beagly/backend load:admin`.

## Progress and leaderboard (`src/progress/`, issue #26)

- Source: only results recorded from devnet, through the `leaderboard` view (0002): Quick and Royale
  `predictions` (written after the settle is confirmed) and Royale prizes from `room_players` of
  finished rooms. Practice is offchain and not stored, so it never counts.
- Points = right picks (1 each, Quick or Royale). Accuracy = correct / predictions (4 decimals, null
  with none). PnL in tUSDC base units: Quick payout - stake, Royale payout - entry on the day the room
  finished. Streak = right picks in a row over both modes in settle order (`streak.ts`). Rank: points,
  then PnL, then wallet.
- `GET /v1/leaderboard?period=day|all&mode=all|quick|royale&day=&limit=` (cached 10 s per query);
  `GET /v1/players/:wallet/progress` (cached 5 s; rank from a 10 s cached ranking). 120 requests per
  IP per minute. Read-only DB connection. Index `0009_progress.sql`.
- Tests: `src/progress/streak.test.ts`, `test/integration/progress.test.ts`,
  `pnpm --filter @beagly/backend load:progress`.

## Live recorder (`src/live/`, issue #15)

Historical cards cannot show holders, security flags or the GT score: CoinGecko only has today's
values. The live recorder reads them while a new pool is exactly 24 hours old.

```sh
pnpm --filter @beagly/backend live:run [--source ws|poll] [--tick 60] [--poll-minutes 10] [--max-calls-day 3000] [--schema dataset] [--once]
pnpm --filter @beagly/backend live:status [--schema dataset]   # read-only: pools per stage
```

- **Sources.** WebSocket `OnchainNewToken` (Analyst plan), filtered to `dex_new` and
  `launchpad_graduated` (`launchpad_new` is a ≈0.5/s firehose of bonding-curve pools, not card
  venues). At start, and every `--poll-minutes` with `--source poll`, the megafilter is polled for the
  newest 20 pools per live venue (age and DEX filters only), covering the downtime (≤ 25 h).
- **Venues.** `pumpswap`, `raydium`, `meteora-damm-v2` (`LIVE_VENUES`). Launchpad pools are not
  recorded live: they need the firehose and a merged migration series. The new token must be the
  pool's base token.
- **Stages** (`live_pools.stage`, pure schedule in `schedule.ts`, `next_due_at` in Postgres):

| Stage | Due at | Work (calls) |
| --- | --- | --- |
| `waiting_24h` | T0+24h, must land by T0+24h+1h | pool info (WS pools), OHLCV pre-check; if it may qualify, token info + top holders (≤ 4) |
| `recorded_24h` | ceil_hour(T0+24h)+5m (last card candle closed) | OHLCV + trades 4 × 6 h (5) → card, leak-checked |
| `carded` | T0+7d+1h | OHLCV → R6v1 (the answer); card + outcome promoted to `cards` / `outcomes` (`origin = 'live'`) (1) |
| `settled_7d` | T0+30d+1h | OHLCV → R7v1 (1) |
| terminal | | `settled_30d`, `ignored`, `not_qualifying`, `missed` (T0+24h window passed), `failed` (6 failed attempts) |

- **What is on a live card.** The historical card (same features, window, p0, trades) plus
  `at24h`: `holders_count`, `top10_share_pct` (includes the LP), `top10_ex_lp_share_pct` (top
  holders minus the `LP` label), `dev_share_pct`, `mint_revoked`, `freeze_revoked`, `honeypot`,
  `gt_score`. Unknown is null, never 0. `assertNoLeak(card, ctx, live)` only accepts `at24h` with
  live provenance: every non-null value needs a source fetched inside [T0+24h, T0+24h+1h] whose own
  as-of (`holders.last_updated`, `last_updated_at`) is not later. A historical card with `at24h` fails.
- **Waiting for result.** `loadLiveCards()` returns `waiting_for_result` until the R6v1 settle. Only
  then does the card enter `cards`, so card sets (Merkle roots) and the Detective use it.
- **Budget.** Every call is in `api_calls` with a `live_*` task. A tick never starts an action whose
  worst-case cost would pass `--max-calls-day` (calls with a `live_*` task in the last 24 h).
  Estimate: 2 calls per dropped pool, 9 per card, +2 to settle.
- **Order under the budget.** Pools already under way go first (cards, then settles), then the new
  T0+24h reads, oldest due first (`prioritize` and the `tick` query). New pools arrive at about
  250 an hour (13 Dec 2026, WebSocket), far more than `--max-calls-day 3000` can pre-check, so the
  reads that the budget cannot reach in their one-hour window end `missed`; a pool that passed its
  pre-check is never starved by newer ones.
- **Restart.** All state is in Postgres; a restart loses only the WebSocket events while it was down
  (the start-up poll covers part of that). Every write is `ON CONFLICT DO NOTHING` and every stage
  change is guarded by the stage it leaves, so re-runs never record twice.
- **Storage.** See `docs/team/coingecko-policy.md` §1, live recorder paragraph (refresh ≤ 24h is pending for these tables).
- Tables: `live_pools`, `live_snapshots` (fields kept from token info / top holders / pool info, no
  holder addresses), `live_cards`, `live_outcomes` (with the hourly series to the horizon for the
  reveal chart), `live_state`. Migration `migrations/0008_live_recorder.sql` (also adds `cards.origin`).
- Tests: `src/live/*.test.ts` (fixtures); `test/integration/live-recorder.test.ts` (Postgres,
  CoinGecko mocked from fixtures, simulated clock, restart); `test/integration/live-recorder.live.test.ts`
  (≤ 6 real calls + 30 s of WebSocket, skipped without a key).
- Deploy as a long-running worker is Dimas's (one process; it must not share a schema with a test).

## RUG/RUN rule (R6v1, 7-day horizon, decided 12 Dec; R7v1 30-day kept for the reveal)

Card sets use **R6v1**: RUG if `p7 < 0.10 × p0` OR daily volume < $100 on each of the last 3 days
before T0+7d; else RUN. Decks are **50:50** (`DEFAULT_RULE`, `DEFAULT_RUG_SHARE` in `rules.ts`).
Why: `docs/research/horizon-study.md` (`pnpm --filter @beagly/backend data:horizons`). Half of the
7-day RUN tokens die by day 30, so RUN means "survived the first week", never "safe".

R7v1, still computed:

Card price `p0` = close of the last hourly candle starting before T0+24h. RUG if
`p30 < 0.10 × p0` OR daily volume < $100 on each of the last 7 days before T0+30d; else RUN.
Store `rule_version` with every outcome (`R7v1` = meta-hash code 1, `R6v1` = code 2, in
`src/data/rules.ts`). The card window is the candles starting in [floor_hour(T0), T0+24h), so the
last hourly candle may close up to 59 minutes after T0+24h. Sampling: ≥ $10k volume and ≥ 12 active hours in the
first 24h. Details: docs/research/dataset-feasibility.md.

## Detective (`src/detective/`, no LLM)

Its own folder, not `src/data/`: it runs at play and reveal time for the card API, not while the
dataset is built. It reads `src/data/rules.ts` and the card's features, and nothing else.

- `detective.ts` is pure: `hints(card, history, opts)` and `explainReveal(card, label, history, opts)`
  take rows and return data; no DB, no API, no clock.
- `features.ts` holds the features and their buckets, versioned as `DETECTIVE_VERSION` (`D1v1`).
- `load.ts` + `report.ts` are only for the dev CLI.

| Feature (T0+24h) | R6v1 AUC | Buckets `[lo, hi)` |
| --- | --- | --- |
| `last6h_volume_share` | 0.304 | < 0.001 · 0.001–0.01 · 0.01–0.1 · ≥ 0.1 |
| `active_hours` | 0.322 | ≤ 20 · 21–23 · ≥ 24 |
| `price_change_pct` | 0.342 | < −93 · −93 to −80 · −80 to −10 · −10 to 100 · ≥ 100 |
| `first6h_volume_share` | 0.648 | < 0.6 · 0.6–0.93 · 0.93–0.99 · ≥ 0.99 |
| `drawdown_from_high_pct` | 0.357 | < −97 · −97 to −93 · −93 to −80 · −80 to −55 · ≥ −55 |
| `sell_share` (trade sample) | 0.626 | < 0.42 · 0.42–0.51 · 0.51–0.59 · ≥ 0.59 |

- **Where the buckets come from:** the cut points are the R6v1 quintile boundaries from
  `docs/research/signal-check.md` (n = 1,013), rounded. They are fixed for every card. Moving one
  needs a new `DETECTIVE_VERSION`.
- **Which cards count:** only revealed cards. A card counts if it has a label, `revealedAt ≤ asOf`,
  the same `rule_version`, and an id different from the card in play.
  - The card in play is never counted, whatever label it carries.
  - Cards with an unknown value for a feature are left out of that feature's buckets.
- **History in the game (#70, `history.ts`):** `loadRevealedHistory(sql, sets)` reads only what the
  caller says is public. A Practice set is public from its publish time, because its answers are
  served on demand after a pick: pass `{ setId, revealedAt }` for the Practice set (set 1), never the
  Daily set. Daily cards count per closed day, settled Quick / Royale cards per settle time
  (`{ setId, leaves: [{ leafIndex, revealedAt }] }`). Ids are `set:leaf` and every row carries its base
  token; pass the card from `cardInPlay(sql, set, leaf)` so the card and every card of its token are
  left out. On the real set 1: 600/600 cards get at least one hint (1,775 hints), each from 599 cards.
- **When a hint is shown:**
  - The card's own value must be known. An unknown value is skipped, never read as 0.
  - The bucket must hold at least `minN` cards (default 30).
  - The bucket's RUG rate must differ from the overall rate by at least `minLift` (default 5 points).
  - Up to 3 hints, strongest lean first; ties follow the AUC order above.
- **Sources:** every hint carries `source`, so the UI can "tap a number". It holds:
  - the rule version and horizon, and the rule text in EN and ID;
  - the feature's definition, data and window;
  - the bucket's bounds;
  - the ids of the revealed cards in the bucket, and how many came from each card set.
- **Text:** EN and ID templates, for example "Of 397 earlier cards where the price fell more than 93%
  in the first day, 75% were RUG by day 7 and 25% were still trading after 7 days."
  - No advice wording.
  - RUN is "still trading after 7 days", never "safe". A test bans words like safe, buy, invest
    and bet.
- **Reveal:** `explainReveal` names the clues that leaned toward the true label and the ones that
  leaned away, with the same statistics. It always adds a note on what RUG and RUN mean.

```sh
pnpm --filter @beagly/backend data:detective --pool <address> [--rule R6v1] [--min-n 30] [--json]
```

The CLI is a dev aid. It treats every OTHER qualifying card (one per token) as revealed and leaves
out every pool of the card's own token. It runs on a read-only connection
(`default_transaction_read_only`) and skips migrations.

Tests:
- `src/detective/detective.test.ts`: fixtures, no DB.
- `test/integration/detective.test.ts`: real `dataset` rows on a read-only connection. Skips with
  the reason when Postgres is not running.

## Daily Challenge Blink (`src/actions/`, issue #19)

One Practice card per UTC day as a Solana Action, so anyone can pick RUG or RUN from X or any
Blink client. Mounted in `src/index.ts` with one line (`app.route("/", dailyActions(...))`, server
owner reviews). Spec read: `solana-developers/solana-actions` `packages/actions-spec/SPEC-v2.3.md`
+ `index.d.ts`, and `packages/solana-actions/src/{constants,utils}.ts` for the headers.

| Route | What |
| --- | --- |
| `GET /actions.json` | rules: `/daily` → `/api/actions/daily`, and `/api/actions/**` to itself |
| `GET /api/actions/daily` | `ActionGetResponse`: card image icon, T0+24h facts, buttons RUG / RUN (`transaction`), plus `card: DisguisedCard` (T0+24h features, `publicSources`, alias `Token #NNNN` from `disguise`; identity-checked with `assertNoIdentity`) for the app's `/daily` page |
| `POST /api/actions/daily?side=rug\|run&day=` | `{account}` → legacy tx with one SPL Memo (relayer-signed fee payer when set), inline next action "come back after the reveal" + `external-link` to the app |
| `POST /api/actions/daily/open?day=` | `external-link` → `${FRONTEND_ORIGIN}/daily?day=YYYY-MM-DD` |
| `GET /api/actions/daily/reveal?day=` | closed days only (default yesterday): answer, name, symbol, CA, pool, launch date, GeckoTerminal links (CoinGecko coin page only with a `coingecko_coin_id`), Merkle proof recomputed to the set root and the devnet `CardSet` root |
| `POST /api/actions/daily/reveal/link?day=&to=token\|pool\|coingecko\|app` | `external-link` for the reveal buttons |
| `GET /api/actions/daily/image.png\|.svg?day=&layout=square\|wide&reveal=1` | card render with attribution; `reveal=1` only for a closed day |

- **Headers** on every Action route, `actions.json` and `OPTIONS` (204): `Access-Control-Allow-Origin: *`,
  `GET,POST,PUT,OPTIONS`, the spec's allowed headers, `X-Action-Version: 2.3`,
  `X-Blockchain-Ids: solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1` (devnet). `*` only on these paths.
- **The pick** is a Memo `beagly:daily:v1|<day>|<set>|<leaf>|<RUG\|RUN>|<sha256 commitment>` signed
  by the player, no other instruction: no token moves, only the devnet fee. **Fee payer** = the
  relayer when `RELAYER_SECRET_KEY` is set (it signs server-side, the player's slot stays empty
  for the wallet, so a player with 0 SOL can pick), else the player. Sponsored builds are limited
  in memory (restart resets): 10 per IP per minute, 3 per wallet per UTC day (a rejected wallet
  prompt can be retried), `DAILY_SPONSORED_MAX_PER_DAY` (default 1000) in total. Over any limit
  the pick is player-pays and the message says so, so exhausting the shared cap cannot block
  players who hold SOL. Wallet and total caps are checked before the IP limit is spent; only fully
  validated requests (side, account, open day, before the cutoff) count. Known gap: a build needs
  no proof of wallet ownership, so anyone can spend another wallet's 3 sponsored builds for the
  day; the full fix (player signs first, relayer co-signs on a second POST) breaks the plain
  Blink flow and waits until after the hackathon.
  A memo timestamps the pick on Solana before the reveal; a v2.4 signed message would not. Legacy
  format because the spec has clients deserialize web3.js `Transaction`. The blockhash comes from
  `SOLANA_RPC_URL`, shared for 10 s. **Picks close at 23:58 UTC** (`PICK_CUTOFF_MS`): a tx built at
  23:59 stays valid ~60-90 s and could be signed after the reveal with the answer known. Anything
  that scores memos must still check the block time is before 00:00 UTC of the next day.
- **Card of the day**: the challenge starts the UTC day after the set's devnet `published_at`; day k
  plays `order[k]`, `order` = leaf indices sorted by `sha256("beagly:daily:v1" ‖ root ‖ u32 LE i)`.
  **No wrap-around**: after `leafCount` days (set 4: 100) the set is exhausted and the Blink says so;
  replaying day k's card on day k + leafCount would replay an answer that is already public. Publish
  a new Practice set before then.
  Root and publish time are onchain, so the operator cannot pick the card after the fact. Limit: the
  operator builds the set, so leaf order could be ground before publishing; Practice has no stake.
- **Hardening**: POST bodies over 4 KiB get 413; uncached PNG renders (~0.2 s of blocking WASM each)
  are limited to 30 per minute (503 + `Retry-After`), cached ones are free; the SVG carries
  `Content-Security-Policy: default-src 'none'; sandbox` and `nosniff`. Set `PUBLIC_API_URL` in
  every deploy: without it links come from the `Host` header and JSON responses are only
  `private`-cacheable. `CardSet` reads share one in-flight call and serve the last good value for
  10 min when a refresh fails (devnet 429). Load test: `pnpm --filter @beagly/backend load:daily`.
- **No leaks**: nothing before the reveal reads `DailySource.reveal`; the card passes
  `assertNoLeak` again; tests scan every pre-reveal response (JSON, SVG, PNG bytes, decoded tx) for
  identity, proof, launch date and today's values, and check the output is the same whatever the answer.
- **Own set**: the Daily Challenge plays `DAILY_SET_ID` (set 4 on the droplet, Practice kind, 100 cards); the server refuses to start when it is not a published Practice set. The Practice API serves set 1 and must never serve or reveal set 4 leaves, or today's answer could be read before the day closes.
- **Data source**: with `DATABASE_URL` set, `src/index.ts` passes `dbDailySource`
  (`src/actions/db-source.ts`, read-only connection): the Practice set `DAILY_SET_ID` with a
  `published_tx`, `card` = the leak-checked `cards.features` only, `reveal` = leaf + proof +
  `pools` symbol (we do not store the token's full name, so name = symbol). Without it,
  `noDailySource` ("no challenge today"). `rpcCardSetReader` checks root, leaf count and kind
  against the `CardSet` PDA. The challenge opens the UTC day after the set's devnet publish time
  (set 1: 13 Dec 2026). Test: `test/integration/daily-source.test.ts` (real dataset + devnet).
  Set `PUBLIC_API_URL` to the public https origin when deployed; with `NODE_ENV=production` the server refuses to start without it.
- **Share links**: Blink URL `solana-action:https://<api>/api/actions/daily`; interstitial
  `https://dial.to/?action=solana-action:<url-encoded>` (the `action` param from the spec helpers; devnet is declared by `X-Blockchain-Ids`). For the app domain to unfurl,
  `frontend/app` serves `/daily` with `og:image` = `<api>/api/actions/daily/image.png?layout=wide`
  and its own `/actions.json` rule `/daily` → `https://<api>/api/actions/daily`.
- **Blink clients, checked 13 Dec 2026 (before relying on any of them, check again):**

  | Client | State | Seen how |
  | --- | --- | --- |
  | `dial.to` (Dialect's renderer) | down: Vercel 503 `DEPLOYMENT_PAUSED`; `/register` 403 | Chrome + r.jina.ai |
  | `dialect.to`, `actions.dialect.to`, `docs.dialect.to`, `actions-registry.dial.to` | 503 or no answer | curl |
  | Dialect Blinks Chrome extension | removed from the Chrome Web Store on 9 Apr 2026 | chrome-stats listing (secondary) |
  | Dialect code | `github.com/dialectlabs` shows one public repo, no blinks repo; `@dialectlabs/blinks` last published 0.22.5 on 11 Apr 2025 | `gh api`, `npm view` |
  | Phantom | **discontinued**: "Phantom has discontinued support for Blinks ... no plans to resume" | docs.phantom.com/developer-powertools/solana-actions-and-blinks |
  | Solflare, Backpack | 2026 articles say they render Blinks; **not proven** (no official doc seen) | web search only |
  | solana.com docs | `/docs/advanced/actions` now redirects to the tools index, which lists Solana Pay but not Actions | Chrome |
  | Blinks registry (needed for X unfurl) | run by Dialect; unreachable with the rest of Dialect | curl |

  So an X unfurl is not available today. What still works, because the Action API is a superset
  of a **Solana Pay transaction request** (GET returns `label` + `icon`, POST `{account}` returns
  `{transaction, message}`; spec `solana-foundation/solana-pay` `typescript/packages/solana-pay/docs/src/SPEC.md`):
  - one `solana:` link per side, e.g.
    `solana:https%3A%2F%2F<api>%2Fapi%2Factions%2Fdaily%3Fside%3Drug%26day%3D<YYYY-MM-DD>`, as a QR
    code or a tap on mobile, for any wallet that supports Solana Pay transaction requests
    (verified: the GET has `label` "Pick RUG or RUN" and `icon`; a wallet scan is **not proven yet**);
  - our own page (`frontend/app` `/daily`, or a test page) that reads the GET, shows the card and
    buttons, POSTs `{account}` and has the connected wallet sign the memo tx;
  - any Blink client that appears later: the API already follows Actions spec v2.3.
- **Testing before a day opens:** the clock is injectable (`ActionsDeps.now`). A preview server with
  `now = Date.now() + shift` (to `2026-12-13T00:10Z`) behind a `cloudflared` quick tunnel served the
  day-1 card, PNG, `actions.json`, spec headers and a 270-byte memo tx on 13 Dec 2026, hours before
  the day opened. Do not leave such a tunnel up: it shows the next card early.
- After deploy: check icon, buttons, the signed memo on Explorer (devnet), then the chained "pick
  recorded" state, in whichever client is used.

## Rules

- No current value ever reaches an unrevealed card. Write a test that fails if one does.
- Every stored field keeps its source (endpoint + timestamp) for the "tap a number" feature.
- Secrets only through `src/env.ts`. Nothing secret is returned by any route or logged.
- Load test the card API and the relayer routes locally before each push.
