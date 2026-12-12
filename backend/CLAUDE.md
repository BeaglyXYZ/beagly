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
| Dataset pipeline | discover pools, build T0+24h cards and T0+30d outcomes, store in Postgres |
| Live recorder | WebSocket `OnchainNewToken` → snapshot each token at age 24h (holders, security, trades) → settle at 7d |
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

## RUG/RUN rule (proposal R7 v1, 30-day horizon; R6 for 7-day/Live)

Card price `p0` = close of the last hourly candle starting before T0+24h. RUG if
`p30 < 0.10 × p0` OR daily volume < $100 on each of the last 7 days before T0+30d; else RUN.
Store `rule_version` with every outcome. Sampling: ≥ $10k volume and ≥ 12 active hours in the
first 24h; decks 60 RUG : 40 RUN. Details: docs/research/dataset-feasibility.md.

## Rules

- No current value ever reaches an unrevealed card. Write a test that fails if one does.
- Every stored field keeps its source (endpoint + timestamp) for the "tap a number" feature.
- Secrets only through `src/env.ts`. Nothing secret is returned by any route or logged.
- Load test the card API and the co-sign route locally before each push.
