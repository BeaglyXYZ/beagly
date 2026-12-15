# Beagly

**Learn to spot rugs by swiping on real Solana tokens, with data from the CoinGecko API.** Practice
is free; Quick and Battle Royale use test USDC on Solana devnet. Each card is a real, disguised Solana token as it looked 24 hours after its pool
launched. You predict **RUG** or **RUN**, and the reveal shows what actually happened and which clue
you missed. The answer to every card is committed on Solana before the card is dealt, so anyone can
check it.

Built for **Long Tail: a CoinGecko API Hackathon on Solana**, Consumer Apps track (Superteam Earn).
**Play:** [app.beagly.xyz](https://app.beagly.xyz) · **Landing:** [beagly.xyz](https://beagly.xyz) ·
**API:** [api.beagly.xyz](https://api.beagly.xyz/v1/health/coingecko) · **X:**
[@beaglyxyz](https://x.com/beaglyxyz) ([launch post](https://x.com/beaglyxyz/status/2132957872980173226)) · **Demo video:** [youtu.be/YMpM9o2yZwU](https://youtu.be/YMpM9o2yZwU)

## Try it

- **Game:** [app.beagly.xyz](https://app.beagly.xyz). Practice needs no wallet. Quick and Battle
  Royale need a Solana wallet on **devnet** (tested with Phantom and Solflare) but no SOL: claim
  100 tUSDC in the app, and the relayer pays every fee.
- **Landing page:** [beagly.xyz](https://beagly.xyz).
- **API base:** `https://api.beagly.xyz`.

```sh
API=https://api.beagly.xyz
curl -s $API/v1/health/coingecko          # {"ok":true}: the backend reaches the CoinGecko API
curl -s $API/v1/practice/next             # a disguised Practice card: T0+24h features, sources, attribution
curl -s $API/api/actions/daily            # today's Daily Challenge (Solana Actions GET)
curl -s $API/v1/rooms                     # open Battle Royale rooms scheduled onchain
curl -s "$API/v1/leaderboard?period=all"  # players ranked by settled predictions
curl -s $API/v1/health/sweeper            # the server-side Quick settle sweeper
```

All six return HTTP 200, as do `https://app.beagly.xyz` and `https://beagly.xyz`.

## Contents

- [Try it](#try-it)
- [Why](#why)
- [How to play](#how-to-play)
  - [Daily Challenge](#daily-challenge)
- [How the CoinGecko API is used](#how-the-coingecko-api-is-used)
- [The public RUG/RUN rule](#the-public-rugrun-rule)
- [How Solana is used](#how-solana-is-used)
- [Formulas](#formulas)
- [Architecture](#architecture)
- [Run it](#run-it)
- [Status](#status)
- [How AI was used](#how-ai-was-used)
- [Screenshots](#screenshots)

## Why

Most people who start trading Solana tokens learn what a rug looks like by losing money to one.
Rug checkers tell you whether a token looks risky *today*. They do not train you, and they never
tell you whether you were right. Beagly gives you the practice instead: real tokens, the data as it
looked on day one, and an honest answer a moment later, without risking your own money.

## How to play

1. **See a card.** A real Solana token from the last six months, at T0+24h (24 hours after its pool
   was created). The card shows only what was knowable then: the first day's hourly chart (indexed
   so the card price is 100), volume, active hours, the shape of the selling, LP removals. No name,
   ticker, address, date, or any of today's values.
2. **Swipe RUG or RUN.**
3. **The reveal.** The answer is the token at **T0+7d** under the public rule
   [R6v1](#the-public-rugrun-rule). The chart plays on to day 7 and the Detective names the clues
   that pointed the right way and the ones that misled. What happened afterwards, up to day 30, is
   shown separately and is not part of the answer.

**RUN means "survived the first week", never "safe".** In our data, half of the tokens that were
RUN at day 7 were RUG by day 30 (324 of 648,
[`docs/research/horizon-study.md`](docs/research/horizon-study.md)). The game says so on every
reveal.

| Mode | How it works |
| --- | --- |
| **Practice** | Free, no wallet. Predict, see the reveal, learn the clue. Every answer can be checked against the card set's onchain root. |
| **Quick** | Predict against the house vault with devnet test USDC (tUSDC). The stake is fixed per card set by admins; you only swipe. Your prediction lands onchain first; the relayer settles it right after in a separate transaction, so the app never holds the answer before you commit. Scrolling past a card skips it at no cost; a skipped card is never shown again. |
| **Battle Royale** | Rooms of 2 to 16 players. Everyone gets the same card each round, picks are sealed until the timer ends, wrong predictions are eliminated, survivors split the pot. No skipping: no prediction in time counts as wrong. After each round the result stays on screen for 10 seconds before the next card is drawn. Timing and room rules are set by admins. |

**Deposit once, then swipe.** In Quick and Battle Royale the player signs one transaction that
deposits tUSDC into a program-owned account and registers a short-lived **session key** kept in the
browser. Swipes are signed by that key, with no wallet popup. The session key can only place
predictions from the deposited balance, within its limit and expiry; it can never withdraw or
transfer. Withdrawals are signed by the player's wallet. A relayer pays the transaction fees and
the account rent, so players need no SOL: a new player claims 100 tUSDC from the in-app faucet
(once per 24 hours), and the deposit + session transaction is co-signed and paid by the relayer.
Renewing an expired session key (or using a new browser) and withdrawing are also paid by the
relayer, so a player whose tUSDC is all in the game is never stuck. The relayer rebuilds every
instruction it is asked to pay for and refuses anything else, and limits each wallet and IP per day.

Beagly is a prediction game about reading data. All value in Quick and Battle Royale is devnet
tUSDC, which has no market value.

### Daily Challenge

One free card a day from Practice set 4, the same card for everyone. The pick is recorded in a
Solana devnet memo with no stake, and the answer opens at 00:00 UTC the next day. The API follows
the Solana Actions spec (`/actions.json`, `GET` and `POST /api/actions/daily`).

**No unfurl on X yet.** `dial.to` and the Dialect Blinks registry
(which X unfurls need) are down, and Phantom has discontinued Blinks; details in
[`backend/CLAUDE.md`](backend/CLAUDE.md) ("Blink clients"). The Action API is
also a **Solana Pay transaction request** (the `GET` returns `label` and `icon`; `POST {account}`
returns `{transaction, message}`), so the Daily can be played with one `solana:` link per side, as
a QR code or a tap on mobile:

```
solana:<URL-encoded $API/api/actions/daily?side=rug&day=YYYY-MM-DD>
solana:<URL-encoded $API/api/actions/daily?side=run&day=YYYY-MM-DD>
```

```sh
API=https://api.beagly.xyz DAY=$(date -u +%F) node -e 'for (const s of ["rug", "run"])
  console.log("solana:" + encodeURIComponent(`${process.env.API}/api/actions/daily?side=${s}&day=${process.env.DAY}`))'
```

For example, a RUG link looks like
`solana:https%3A%2F%2Fapi.beagly.xyz%2Fapi%2Factions%2Fdaily%3Fside%3Drug%26day%3DYYYY-MM-DD`.
Scanning one of these links with a wallet is **not proven yet**.

## How the CoinGecko API is used

CoinGecko is the only source of market data in Beagly. Without it there are no cards, no answers
and no Detective. Every call goes through one client,
[`backend/src/coingecko/client.ts`](backend/src/coingecko/client.ts) (rate limiter, retries, call
budget), on the backend only. The key is read only by `backend/src/env.ts`, sent only as a header,
scrubbed from errors and never reaches the browser. Every attempt the data pipeline makes is logged
to `dataset.api_calls` (endpoint, path without the key, status, latency, credits).

All data is onchain (GeckoTerminal) data on the `solana` network:

| Endpoint | What Beagly uses it for | Code |
| --- | --- | --- |
| `GET /onchain/pools/megafilter` | Discover pools by venue (PumpSwap, Raydium, Raydium LaunchLab, Meteora DAMM v2, Meteora DBC) and creation window, newest first. Filtered only by age and `dexes`, because every metric filter uses today's values | [`discover.ts`](backend/src/data/discover.ts) |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | The hourly series from launch: the card chart and features (first 24 h), the qualifying filter, the T0+7d answer and the T0+30d "what came after" | [`ohlcv.ts`](backend/src/data/ohlcv.ts), [`rules.ts`](backend/src/data/rules.ts) |
| `GET /onchain/networks/solana/tokens/{token}/info` | Only `launchpad_details`: follow a launchpad token to the pool it migrated to, so its series continues after graduation | [`ohlcv.ts`](backend/src/data/ohlcv.ts) |
| `GET /onchain/networks/solana/pools/{pool}/trades/range` | Trades of the first 24 h (four 6-hour slices): sell share, unique wallets, trade size, concentration | [`trades.ts`](backend/src/data/trades.ts) |
| `GET /onchain/networks/solana/pools/{pool}/liquidity_events` | LP removals (PumpSwap and Meteora DAMM v2) between T0 and T0+30d | [`liquidity.ts`](backend/src/data/liquidity.ts) |
| `GET /ping` | The backend's `/v1/health/coingecko` liveness route | [`index.ts`](backend/src/index.ts) |

**Calls recorded** in `dataset.api_calls` (local database, read after
the second collection run finished; 2,800 qualifying tokens):

| Endpoint | Calls |
| --- | --- |
| `pools/{pool}/trades/range` | 12,247 |
| `pools/{pool}/ohlcv/hour` | 10,018 |
| `pools/{pool}/liquidity_events` | 1,966 |
| `pools/megafilter` | 1,531 |
| `tokens/{token}/info` | 552 |
| **Total** | **26,314** (26,309 credits; 5 timeouts with HTTP 408) |

By design, playing makes **no** CoinGecko calls: cards are built ahead of time and committed
onchain, and the card API serves them from the database.

**Attribution.** Every screen that shows CoinGecko data must carry one line close to the data,
defined once as `ATTRIBUTION` in [`packages/shared/src/attribution.ts`](packages/shared/src/attribution.ts):
"On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com) · Powered by
[CoinGecko API](https://www.coingecko.com/en/api/)", at a legible size of at least 10 px. Before a
card is revealed the links go to the GeckoTerminal home page, never to the token's own page, which
would give the answer away. The current placeholder app screen already renders it from
`ATTRIBUTION`; the game screens are in progress.

On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com). Powered by
[CoinGecko API](https://www.coingecko.com/en/api/).

**Storage policy** ([`docs/team/coingecko-policy.md`](docs/team/coingecko-policy.md), following
the API Terms' caching section): keep only the fields a card, its reveal, its outcome and the
Detective need, each stored with the endpoint and time it was read (done in the pipeline); host the
database on managed Postgres with encryption at rest and TLS, and re-fetch the active decks at least
every 24 hours, pulling any card that cannot be re-fetched (both arrive with the hosted deployment,
in progress). Only hashes go onchain, never prices or volumes. The data and the labels are not sold
or exported.

## The public RUG/RUN rule

The answer to a card is not a judgement call. It is computed from one public CoinGecko endpoint by
a versioned rule, and the version is stored with every outcome and written into every leaf hash.
Code: [`backend/src/data/rules.ts`](backend/src/data/rules.ts).

**R6v1** (rule code 2, used by every card set):

> For a pool with T0 = `pool_created_at`, take the hourly USD OHLCV from
> `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour`.
> Card price `p0` = close of the last hourly candle that starts before T0+24h.
> Answer price `p7` = close of the last hourly candle that starts before T0+7d.
> Daily volume `v_k` = volume of the candles starting in [T0+7d − k·24h, T0+7d − (k−1)·24h), k = 1..3.
> **RUG** if `p7 < 0.10 × p0`, or `v_1`, `v_2` and `v_3` are all below $100. Otherwise **RUN**.
> For a launchpad pool that graduated, its series is merged with the destination pool's
> (`launchpad_details`): per hour, volumes add up and the price comes from the busier pool.

So RUG means "the price collapsed or trading died within a week". **R7v1** (code 1) is the same
rule at 30 days with the last 7 days of volume; it is computed for the "what came after" part of
the reveal and is never the answer. Changing any threshold means a new version.

**Which tokens become cards.** At least $10,000 of volume and at least 12 active hours in the first
24 hours, launched on PumpSwap, Raydium, Raydium LaunchLab, Meteora DAMM v2 or Meteora DBC, and
not an established coin (no CoinGecko coin id). Decks are 50:50 RUG:RUN, so no "always swipe one
side" strategy wins.

**Why 7 days, and is the card readable?** Decided on 1,013 qualifying tokens and re-checked on
2,800 (one card per token)
with logistic regression and a depth-3 decision tree, 5-fold cross-validation repeated 5 times:

| Horizon | RUG share | AUC (logistic) | Accuracy | Always the majority side |
| --- | --- | --- | --- | --- |
| 7 days (R6v1), 1,013 tokens | 36.0% | 0.764 | 74.8% | 64.0% |
| 30 days (R7v1), 1,013 tokens | 65.3% | 0.651 | 65.5% | 65.3% |
| 7 days (R6v1), 2,800 tokens | 41.1% | 0.758 | 72.5% | 58.9% |
| 30 days (R7v1), 2,189 tokens old enough | 68.1% | 0.663 | 68.0% | 68.1% |

At 7 days the first day's data carries a real signal; at 30 days a model does no better than always
answering RUG. The 7-day signal holds for tokens still trading in their last hour (AUC 0.743,
n = 934), across venues (PumpSwap 0.772, Raydium 0.762, Meteora DAMM v2 0.678) and on a time split
(train before 28 Sep 2026, test after: AUC 0.706 to 0.770; on 2,800 tokens, train before 12 Oct,
test after: 0.747). R6v1's thresholds were written before
the study and were not tuned on it. Strongest single clues: almost no volume in the last 6 hours of
day one, few active hours, a price already down more than 93%, volume piled into the first 6
hours, a high sell share. Sources: [`docs/research/horizon-study.md`](docs/research/horizon-study.md),
[`docs/research/signal-check.md`](docs/research/signal-check.md),
[`docs/research/dataset-feasibility.md`](docs/research/dataset-feasibility.md) (team research
notes, in Indonesian; the result tables are numbers).

Limits we state plainly: the sample leans to Sep–Nov 2026; trades are a sample (a lower bound on
wallets and trade counts); holder counts, top-10 share and mint/freeze authority are not on cards
for old tokens because CoinGecko only has today's values for them; and whether **people** can beat
the base rate is not proven yet (that needs playtests).

Reproduce (no API calls, from the stored series):

```sh
pnpm --filter @beagly/backend data:horizons
pnpm --filter @beagly/backend data:signal
```

**The Detective** ([`backend/src/detective/`](backend/src/detective/)) explains cards with rules and
statistics, **no LLM**. A hint such as "of the earlier cards where the price fell more than 93% in
the first day, most were RUG by day 7" is counted only over cards that were already revealed, never
the card in play; a bucket needs at least 30 cards and a clear lean before it is shown; every
number carries its source (rule, feature, bucket, the card ids behind it). A test bans advice
words such as "safe", "buy", "invest" and "bet".

## How Solana is used

One Anchor program, [`contract/programs/beagly`](contract/programs/beagly), live on **devnet**,
with a TypeScript client generated by Codama ([`packages/beagly-client`](packages/beagly-client)).
Design: [`docs/design/game-modes.md`](docs/design/game-modes.md),
[`docs/research/solana-design.md`](docs/research/solana-design.md),
[`contract/CLAUDE.md`](contract/CLAUDE.md).

- **Answers are committed before any card is dealt.** A card set is a Merkle tree; each leaf is
  `sha256(0x00, "beagly:leaf:v1", set_id, leaf_index, outcome, meta, salt)`, where `meta` hashes the
  mint, pool, the sha256 of the card's canonical snapshot and the rule version, and `salt` is a
  per-leaf HMAC secret. `publish_card_set` stores only the root, the deck's RUG share and the
  stake. Nothing onchain reveals an outcome before its reveal. The hashing is byte-identical in
  Rust and TypeScript, checked by shared golden vectors.
- **The operator cannot choose the cards.** Draws are two steps: a request records
  `seed_slot = slot + 1`, then anyone can call the draw, which uses the hash of the first slot at or
  after `seed_slot` from the `SlotHashes` sysvar, the set's root and a nonce. Quick cards are marked
  in a `used` bitmap and dealt once globally, because a revealed answer is public.
- **Reveal is a Merkle proof.** `reveal_card` (Practice) and `quick_settle` verify the leaf against
  the committed root. In Quick, `quick_predict` is signed by the session key (relayer as fee
  payer) and `quick_settle` follows in a separate transaction, so no client sees the answer before
  the prediction is onchain. If a reveal is withheld, `quick_claim_timeout` pays the player as if
  they were right after 300 s; a settle sweeper on the server settles every predicted card,
  including ones played without the relayer, well before that.
- **Battle Royale** picks are sealed (`sha256` commitment in `Room.commits`) and revealed after the
  timer. All wrong in a round voids the round; the house never adds to a room's pot.
- **Accounts:** `Config` (authority, admin list, relayer, mint, Quick parameters, pause per mode),
  `RoyaleSettings`, `CardSet { merkle_root, kind, p_rug, stake, used }`, `PlayerAccount` (balance +
  session key with expiry and limit), `HouseVault`, `QuickDeal`, `Room`. Admin instructions check
  the onchain admin list.
- **Upgradeable deploy.** BPF Upgradeable Loader, SBPFv3 (devnet only accepts v3 for new deploys),
  never `--final`. Every account starts with a `version` byte and long-lived accounts keep zeroed
  `_reserved` space, so new fields need no migration. The upgrade authority and the config
  authority are separate keys. Anything that bounds what the house can lose (`update_config`,
  `publish_card_set`, `set_card_set_stake`) is for the config authority only; other admins can
  pause, fund the house and schedule rooms.
- **Tests:** LiteSVM tests per area in `contract/programs/beagly/tests`, and end-to-end tests on an
  embedded Surfpool network with real transactions through the generated client (including an
  in-place program upgrade).

### Devnet addresses

Each address below was read from devnet with `getAccountInfo`.

| What | Address |
| --- | --- |
| Program (upgradeable, executable) | [`96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm`](https://explorer.solana.com/address/96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm?cluster=devnet) |
| ProgramData | [`8jctigPait3mmnUiRGVikQFyjNGc5WGho4FkacXvqjbn`](https://explorer.solana.com/address/8jctigPait3mmnUiRGVikQFyjNGc5WGho4FkacXvqjbn?cluster=devnet) |
| Config | [`FjUxephZhHxPuhZo5xkiQ8cGNC6JipY2kW8u4x5E4vXK`](https://explorer.solana.com/address/FjUxephZhHxPuhZo5xkiQ8cGNC6JipY2kW8u4x5E4vXK?cluster=devnet) |
| RoyaleSettings | [`6iW9RZHNo8wz8LftUjAp1cW1GSRWqL3vLAVrcr9uUdsU`](https://explorer.solana.com/address/6iW9RZHNo8wz8LftUjAp1cW1GSRWqL3vLAVrcr9uUdsU?cluster=devnet) |
| HouseVault | [`GV6Njom75nWFVqEH2929c6dqz4ePFw47rbbZdm5f6A7a`](https://explorer.solana.com/address/GV6Njom75nWFVqEH2929c6dqz4ePFw47rbbZdm5f6A7a?cluster=devnet) |
| House vault token account (10,000 tUSDC) | [`EhpU2P7cSrHTDR168cbJeW2bsL4AdjR3NetjF8K1Xs1E`](https://explorer.solana.com/address/EhpU2P7cSrHTDR168cbJeW2bsL4AdjR3NetjF8K1Xs1E?cluster=devnet) |
| tUSDC mint (6 decimals, devnet test token) | [`ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk`](https://explorer.solana.com/address/ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk?cluster=devnet) |
| tUSDC mint authority (faucet key, for the in-app faucet) | [`7aNxiqDVX2VWeR8RBZRJzWrWDZ5NStWs56cHnwvB6meS`](https://explorer.solana.com/address/7aNxiqDVX2VWeR8RBZRJzWrWDZ5NStWs56cHnwvB6meS?cluster=devnet) |
| Config authority and admin | [`D2QBMU7MQbS5nysejLHnL27P7cadUV11pYh9mnDshZAK`](https://explorer.solana.com/address/D2QBMU7MQbS5nysejLHnL27P7cadUV11pYh9mnDshZAK?cluster=devnet) |
| Relayer (fee payer) | [`5Xdf5re29oJpuvtxXxW7g1kK1TUZkSxWswLcfjkZtqh7`](https://explorer.solana.com/address/5Xdf5re29oJpuvtxXxW7g1kK1TUZkSxWswLcfjkZtqh7?cluster=devnet) |
| Upgrade authority (deployer, to move to a multisig) | [`2nWSXhWEXp3pgF2Wsg8BtuJ56XYgcuherbneN6CNzU3o`](https://explorer.solana.com/address/2nWSXhWEXp3pgF2Wsg8BtuJ56XYgcuherbneN6CNzU3o?cluster=devnet) |
| Room scheduler (admin, backend room worker) | [`8YAtjhrTdaf3GT7UTumJqLw68ua8iDEnaiEwXEb2G4Wk`](https://explorer.solana.com/address/8YAtjhrTdaf3GT7UTumJqLw68ua8iDEnaiEwXEb2G4Wk?cluster=devnet) |

Transactions: [deploy](https://explorer.solana.com/tx/hvjji6KDhMXtXKVsMsRY3oN736VNHJyRKi5oLsqkHEXmxqrGr2R6UoDwUTJ8wx5KipZeapUh1zLMA4bpZrcG227?cluster=devnet),
[config init](https://explorer.solana.com/tx/2vBmvkxdo6dQJ6YAckcaJGyWXMZ8FTpgyQQcHGtShvLYgNgJi628qXtMLNHmTsQLrhD61N8VkjT77eZZQbwuuxEy?cluster=devnet),
[last upgrade](https://explorer.solana.com/tx/5QRXzMUAs7sxQFNXvbajMc8wnVyZYAUaWoA57LPPfe7g3je4PakEnAmyY4dFyGUJ74eZdPCW2zBZB1TRA8KVFgr2?cluster=devnet)
(authority-only house limits, public/private room id ranges; checked after it by simulations on
devnet).
Devnet parameters: Quick house edge 300 bps, max liability 100 bps of the free vault, daily limit
500 tUSDC; Battle Royale 15 s to pick, 15 s to reveal, 10 rounds, 2–16 players, fee 200 bps,
entries 1 / 5 / 10 tUSDC.

**Card sets on devnet** (all rule R6v1, 50 RUG : 50 RUN, one token per card across all sets, built
with `data:sets --plan` so no venue gives the answer away). Each root was recomputed from every leaf
with `@beagly/shared` before publishing, and the onchain root matches the database:

| Set | Account | Cards | Merkle root | Publish tx |
| --- | --- | --- | --- | --- |
| 1 Practice | [`DDR33YoKpTrAR4jyqnKPMstbo1jfpmBjoBrv9UP1s5yS`](https://explorer.solana.com/address/DDR33YoKpTrAR4jyqnKPMstbo1jfpmBjoBrv9UP1s5yS?cluster=devnet) | 600 | `a6253c7057c690844a73816f48fc761cffcbbe0d467902b89add85926ad1f83d` | [tx](https://explorer.solana.com/tx/4NeHJ1NM1wtUV2Xh4cJRSXx2hyqjrUcttT5X7hGMjxYbTdMt5vwkYgShViMChk5SLo4ksGG5oJkGwu9kbd9WhaBD?cluster=devnet) |
| 2 Battle Royale | [`FNPHCdBmsAciJuFPnwxLBJsgFA4GW9UDyRfYRjhL8VCV`](https://explorer.solana.com/address/FNPHCdBmsAciJuFPnwxLBJsgFA4GW9UDyRfYRjhL8VCV?cluster=devnet) | 400 | `feed455abe04bcc9948d5fccbc70d05bcbedfe86349c839f3e562622f2d7b986` | [tx](https://explorer.solana.com/tx/nug7cuoVCP18RhaGsG3dNPR5YNBbBLPGWMLjSvQtse2XYGKtRwqhK2qk6tvxL5HhiehTJZRvvHZjMn5Goe4LoFT?cluster=devnet) |
| 4 Practice, Daily Challenge only | [`EAARu1aeWGHyFfBdKez2fCjqUVTSwejNZjPxWKyfAJ58`](https://explorer.solana.com/address/EAARu1aeWGHyFfBdKez2fCjqUVTSwejNZjPxWKyfAJ58?cluster=devnet) | 100 | `688c92f19385ccdbd91ce12834fe9053b715a4f76faf27348a7e7dd17ce41954` | [tx](https://explorer.solana.com/tx/4Zi9o7QhyVvhyiHWQZ11roZ5r918c3WmURHRMe2gP4RAFo1T9oQvri49KwBhB37bcjHS4vobRJsg2jrJXqthQYCv?cluster=devnet) |
| 3 Quick (stake 1 tUSDC) | [`CHmES9dsJr868ZGnBjKzCndG8E5YXrLfSkePSYKVyqUk`](https://explorer.solana.com/address/CHmES9dsJr868ZGnBjKzCndG8E5YXrLfSkePSYKVyqUk?cluster=devnet) | 1,200 | `0c2b7d78667d5aa29b88a173c3ea2e86180915e034f000367bb7b23e3c73e64e` | [tx](https://explorer.solana.com/tx/2ck3nRmpZpZsUW3qjpm3F8EA96jGkv6ad155gNFPMtwF75jVpMmRu3oCve83Rm2oK3yztsoUnrzaSuCMusCz1g7z?cluster=devnet) |

Check it yourself without any key:

```sh
curl -s https://api.devnet.solana.com -H 'content-type: application/json' -d \
  '{"jsonrpc":"2.0","id":1,"method":"getProgramAccounts","params":["96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm",{"encoding":"base64","dataSlice":{"offset":0,"length":0}}]}'
```

## Formulas

**Quick** (player against the house vault). `p_s` is the share of side `s` in the card set
(published onchain with the root; 0.5 on a 50:50 deck), `h` the house edge.

```
multiplier  m_s = (1 − h) / p_s
right:      receive stake × m_s   (the stake comes back inside it)
wrong:      the stake goes to the house vault
```

A random guesser on either side expects `p_s × m_s − 1 = −h`, so always picking one side cannot
drain the vault, while a player who reads cards well beats the house: skill is what gets paid. With
`h` = 3% on a 50:50 deck, both sides pay 1.94× the stake. A prediction is refused if its possible
profit exceeds `max_liability_bps` of the vault's free balance, and each player has a daily limit.

**Battle Royale** (players against each other).

```
N = players, E = entry, f = protocol fee
Pot = N × E × (1 − f)
each round: if anyone alive was right, only they continue; if everyone was wrong, the round is void
end: one player left, or rounds_max reached → each survivor receives Pot / survivors
```

If everyone survives to `rounds_max`, each gets `E × (1 − f)` back: profit only ever comes from
players who lost, and the house never tops up a room. Fewer than 2 players at the start, or a room
stuck past its deadline, and anyone can cancel it and refund the entries. Worked examples:
[`docs/design/game-modes.md`](docs/design/game-modes.md).

## Architecture

```
frontend/app (Next.js)  ── REST ──>  backend (Hono)  ── x-cg-pro-api-key ──>  CoinGecko API (onchain)
   │  wallet + session key           │  Postgres: pools, OHLCV, trades, cards, outcomes, card sets
   │  verifies Merkle proofs         │  relayer (fee payer + reveal), room worker, admin API
   └──── devnet RPC (read) ────>  Beagly program (Anchor, devnet) <── relayer / admin txs
                     Config · CardSet{merkle_root} · PlayerAccount · HouseVault · Room
```

Data flow: megafilter discovery → hourly OHLCV screening (qualifying filter) → first-day trades
and LP removals → leak-checked T0+24h cards + R6v1/R7v1 outcomes → 50:50 card sets with a Merkle
root and a proof per leaf → `publish_card_set` on devnet → cards served without identity → reveal
with proof.

| Path | What |
| --- | --- |
| [`contract/`](contract/) | Anchor program, LiteSVM and Surfpool tests, devnet deploy and init scripts |
| [`packages/beagly-client/`](packages/beagly-client/) | TypeScript client generated from the IDL with Codama |
| [`packages/shared/`](packages/shared/) | Hashing that matches the program, shared types, `ATTRIBUTION` |
| [`backend/`](backend/) | Hono API, CoinGecko client, data pipeline (`src/data/`), Detective (`src/detective/`) |
| [`frontend/app/`](frontend/app/) | The game (Next.js 16, React 19) |
| [`frontend/landing/`](frontend/landing/) | Landing page |
| [`docs/`](docs/) | Research, decisions, game design, team workflow |

## Run it

Requirements: Node 24, pnpm 12, Docker (local Postgres). For the program: Rust 1.89, Anchor CLI
1.0.2, Solana CLI 3.0.13 (see [`contract/CLAUDE.md`](contract/CLAUDE.md)).

```sh
pnpm install
pnpm lint && pnpm typecheck                      # no keys needed
pnpm turbo run test --filter='!@beagly/contract' # TS unit tests, no keys or Rust needed
pnpm test                                        # everything, incl. anchor build + LiteSVM tests

docker compose up -d                             # Postgres on localhost:54329
cp backend/.env.example backend/.env             # add COINGECKO_API_KEY and
                                                 # DATABASE_URL=postgres://beagly:beagly@localhost:54329/beagly
cp frontend/app/.env.example frontend/app/.env.local

pnpm --filter @beagly/backend dev                # http://localhost:8787 (/health, /v1/health/coingecko)
pnpm --filter @beagly/app dev                    # http://localhost:3000
pnpm --filter @beagly/landing dev                # http://localhost:3001
```

Build the dataset (uses CoinGecko calls; every step is idempotent and resumable). Building card
sets also needs `SALT_MASTER_KEY` (32-byte hex) in `backend/.env`:

```sh
pnpm --filter @beagly/backend data:migrate
pnpm --filter @beagly/backend data:collect --target 1000   # discover → screen → trades → liquidity → cards + outcomes
pnpm --filter @beagly/backend data:stats
pnpm --filter @beagly/backend data:sets --kind practice --size 200
pnpm --filter @beagly/backend data:detective --pool <pool address>
```

Program:

```sh
pnpm contract:build        # anchor build
pnpm contract:test         # anchor build + LiteSVM tests
pnpm contract:e2e          # end-to-end on an embedded Surfpool network (needs the Solana CLI on PATH)
```

Backend integration tests (`pnpm --filter @beagly/backend test:integration`) use the local
Postgres and a few live CoinGecko calls.

Last full run on `main` (f8d0fec): lint 336 files clean, typecheck clean, backend unit
268/268, shared 2/2, client 6/6, LiteSVM 100/100. Backend integration tests on an embedded Surfpool
network, run for the latest backend changes: Battle Royale rooms 9/9 (#137), and
sponsored withdraw, session renewal and deposit 24/24 (#142). The full integration suite last ran
at 116/116. Load tests live in
`backend/test/load/` (`load:relayer`, `load:rooms`, `load:deposit`, `load:progress`, `load:admin`);
`load:rooms` joined 15 of 15 players and served 500 parallel room reads in 15 ms, and
`load:deposit` took 64 of 64 parallel deposits with p95 under 600 ms;
`load:progress` answered 500 of 500 leaderboard and progress requests with p95 under 55 ms over
2,000 wallets and 40,000 predictions.

## Status

| Part | State |
| --- | --- |
| CoinGecko data pipeline, cards, R6v1/R7v1 outcomes, card sets with Merkle proofs | Merged |
| Horizon study and signal check | Merged ([`docs/research/`](docs/research/)) |
| Detective, no LLM | Merged; served at `/v1/cards/{set}/{leaf}/hints` (200 on the live API) |
| Anchor program: card sets, Practice reveal, deposit + session key, Quick, Battle Royale, admin | Merged, deployed on devnet |
| Devnet init: tUSDC mint, Config, Royale settings, funded house vault; faucet key and relayer are the backend server's keys (#75, #77) | Done |
| Published card sets on devnet (Practice 600, Royale 400, Quick 1,200, Daily 100) | Done |
| Game database schema and migrations | Merged (#76) |
| Card and reveal API `/v1` | Merged (#78), live at the [API base](#try-it) |
| Backend hosting | Live at `https://api.beagly.xyz` |
| Relayer: Quick deal, predict and settle; sponsored deposit (players need no SOL); RPC rate-limit handling (#79, #92, #99) | Live |
| Sponsored session renewal and withdraw, no SOL needed (#141, #142, #143); deposits from wallets that raise the priority fee, such as Solflare (#135, #138) | Live; a Solflare deposit was confirmed in the app |
| Battle Royale review pause: 10 s between a round's result and the next draw, with a countdown in the app (#137, #140) | Live |
| Settle sweeper on the server: settles every predicted Quick card, health at `/v1/health/sweeper` (#90) | Live |
| tUSDC faucet, 100 tUSDC per wallet per 24 h (#57) | Live |
| Battle Royale rooms: scheduled public rooms, private rooms with a code, server reveals picks after the timer (#88) | Live |
| Leaderboard and player progress (#97) | Live |
| Admin API, Sign In With Solana, admin actions built as unsigned transactions the admin's wallet signs (#98) | Live |
| Program upgrade: house limits for the config authority only, public/private room id ranges (#89, #91) | Live on devnet |
| Game UI (Practice feed, swipe, reveal with the Detective, "Verified on Solana" panel, Quick, Battle Royale rooms, Daily, ranks, profile) | Live at [app.beagly.xyz](https://app.beagly.xyz) |
| Landing page | Live at [beagly.xyz](https://beagly.xyz) |
| Live recorder (real 24 h snapshots of new tokens with holders and security) | Running on the backend server; its current output was not re-checked for this README |
| Daily Challenge | Live (Actions API on Practice set 4). No X unfurl yet (Blink clients down); playable via [Solana Pay links](#daily-challenge), wallet scan not proven yet |

All code in this repository was written during the hackathon (first commit 12 Dec 2026).

## How AI was used

- **Building.** The team used Claude Code as a coding agent throughout: research on the CoinGecko
  endpoints and the hackathon rules, the data pipeline, the Anchor program and its tests, and these
  docs. Each directory has a `CLAUDE.md` with the rules the agent must follow (no secrets, no
  answer leaks, no fabricated figures, claims only from data seen in the session). Contract work
  loads the Solana Foundation `solana-dev` skill. Changes reach `main` through pull requests that
  a human on the team approves.
- **In the product.** None. The Detective is rules and statistics over revealed cards, with no LLM
  and no model call at play time, so every hint is reproducible and traceable to its data.
- **Research numbers.** Every figure in `docs/research/` comes from API responses or database
  queries recorded in the session that produced it; anything not seen is marked "not proven yet".

## Screenshots

From the live app and landing page (headless Chrome, phone size, no wallet).

![Landing page, beagly.xyz](docs/screenshots/landing.jpg)

| A card (Practice) | The reveal | The clue and the check on Solana | Daily Challenge |
| --- | --- | --- | --- |
| ![A disguised card at T0+24h](docs/screenshots/card.png) | ![The answer by day 7, the token's name and the chart](docs/screenshots/reveal.png) | ![The Detective's clue, the token's links and Verified on Solana](docs/screenshots/detective-verified.png) | ![The Daily Challenge with the CoinGecko attribution](docs/screenshots/daily.png) |

Demo video: [youtu.be/YMpM9o2yZwU](https://youtu.be/YMpM9o2yZwU). Live app: [app.beagly.xyz](https://app.beagly.xyz).

## Data

On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com). Powered by
[CoinGecko API](https://www.coingecko.com/en/api/). Beagly is not affiliated with or endorsed by
CoinGecko. Nothing in Beagly is financial advice.
