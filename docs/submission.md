# Submission draft: Long Tail, Consumer Apps track

Text to paste into the Superteam Earn form for
<https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data>. Deadline
**15 Dec 2026, 23:59 UTC**. Fill every `TODO` before submitting; every figure below is one the
README cites, so update both together. Submitting needs Axel's approval.

## Links

| Field | Value |
| --- | --- |
| Live app | TODO (#27; the app is not deployed yet) |
| API (live) | <https://165-22-252-6.sslip.io/v1/practice/next> |
| GitHub repo | <https://github.com/BeaglyXYZ/beagly> (**private today: make it public before submitting**, after a last secret check) |
| Demo video (≤ 3 min) | TODO (#39) |
| Program on devnet | <https://explorer.solana.com/address/96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm?cluster=devnet> |
| Track | Consumer Apps (this project is entered in one track only) |

## Project name

TODO (product name still open; "Beagly" is the repository name).

## One-liner (≤ 140 characters)

> A free swipe game that trains new Solana traders to spot rugs on real tokens, with every answer locked on Solana first.

## Description

> Most people learn what a rug looks like by losing money to one. Rug checkers tell you whether a
> token looks risky today; they never train you and never tell you whether you were right.
>
> Each card is a real Solana token, disguised, exactly as it looked 24 hours after its pool
> launched: the first day's hourly chart, volume, active hours, the shape of the selling, LP
> removals. You swipe RUG or RUN. The reveal plays the chart on to day 7, gives the answer under a
> public rule anyone can recompute from one CoinGecko endpoint, and the Detective names the clue
> you missed. What happened up to day 30 is shown separately: RUN means "survived the first week",
> never "safe".
>
> Practice is free and needs no wallet. Quick lets you predict against a house vault with devnet
> test USDC, and Battle Royale puts 2–16 players on the same card each round until one is left.
> Players never need SOL: a faucet gives test USDC, and a relayer pays fees and rent. After one
> deposit, a session key signs every swipe, so there is no wallet popup per card.

## How the CoinGecko API is used

> CoinGecko onchain (GeckoTerminal) data is the whole product: without it there are no cards, no
> answers and no Detective. The pipeline discovers new Solana pools with `pools/megafilter`, screens
> them with hourly OHLCV, reads the first day's trades (`trades/range`) and LP removals
> (`liquidity_events`), follows launchpad tokens to their graduated pool (`tokens/{token}/info`),
> and computes each answer from OHLCV with the public rule R6v1: RUG if the price at day 7 is under
> 10% of the card price, or volume was under $100 on each of the last 3 days. 26,314 recorded
> calls built 2,800 qualifying tokens. A study on those tokens decided the horizon: at 7 days the
> first day's data predicts the answer (a simple model is right 72.5% of the time, against 58.9% for
> always picking the more common side); at 30 days it does no
> better than always guessing RUG. Every screen with CoinGecko data carries the attribution line,
> and calls happen on the backend only.

## How Solana is used

> One Anchor program on devnet. Each card set is a Merkle tree whose root is published before any
> card is dealt, so the operator cannot change an answer. The program draws cards itself from the
> SlotHashes sysvar, so the operator cannot pick them either. Every reveal is a Merkle proof
> checked onchain. Players deposit once and register a session key that can only predict, never
> withdraw. Quick predictions settle against a house vault with a capped liability, and a timeout
> pays the player if a reveal is ever withheld. Battle Royale picks are sealed with a hash
> commitment and revealed after the timer. Four card sets are live on devnet (Practice 600, Royale
> 400, Quick 1,200, Daily 100), and the Daily Challenge records each pick as a devnet memo through
> a Solana Actions / Solana Pay endpoint.

## Team

| Who | Role |
| --- | --- |
| Axel (`Lexirieru`) | Anchor program, data pipeline, RUG/RUN rule, Detective, Daily Challenge |
| Dimas (`dimasriat`) | Backend: API, relayer, faucet, rooms, admin, deploy |
| Izhar (`izhharfarhan`) | Game app, landing page, brand, demo video |

## Before pressing submit

Follow `docs/submission-checklist.md` §5. In short: app deployed and linked, screenshots and video
in the README, README status re-read against `main`, repo public after a secret check,
excluded-countries list checked, then submit and post the announcement from §6 of the checklist.
