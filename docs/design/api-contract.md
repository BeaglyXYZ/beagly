# API contract v1 (backend ↔ frontend/app)

The source of truth is `packages/shared/src/api.ts` (types only, imported by both sides). This
note explains the rules behind it.

- Base path `/v1`; JSON; money is tUSDC base units as decimal strings; times are unix seconds.
- **No leaks:** a `DisguisedCard` carries only T0+24h features. Identity, outcome and later prices
  are only in a `Reveal`, served after the prediction is final (Practice: in the predict response;
  Quick: after the settle tx; Royale: after the round's reveal). The API never serves set 4 (Daily
  Challenge, served by the Blink routes in `backend/src/actions/`).
- **Card sources before the reveal** are `PublicSource[]`: endpoint template, card part and window in
  words, no address, query or time. The exact `Source[]` (path + fetch time) is only in the `Reveal`.
- **Gates (#22):** Quick cards only from a drawn, unexpired `QuickDeal` (unpredicted ones); a Royale
  card only while its round is picking or revealing; hints only for the card in play; a Quick / Royale
  reveal only after its reveal tx is recorded (`403 not_revealed` before).
- **Reveal:** `GET /v1/reveal/:setId/:leaf` returns `{ card, reveal, attribution }`. `card` is the
  same `DisguisedCard` (front: features, alias, public sources) the deal, round and Practice routes
  served for that leaf, built and leak-checked the same way, so the reveal screen can show the front
  without a live deal. The chart to T0+7d is the answer; T0+7d → T0+30d is `chartAfter`, shown apart as
  "what came after". RUN means "survived the first week", never "safe".
- **Verifiable:** every reveal includes the Merkle proof and the CardSet address, so the app can
  recompute leaf → root with `@beagly/shared` and compare it with the account on devnet.
- **Attribution:** every response with CoinGecko data carries `attribution` (`ATTRIBUTION`), so card
  responses are wrapped: `{ card, attribution }`, `{ card, reveal, attribution }`, `{ cards, expiresAt, attribution }`.
- Errors: `{ error: { code, message } }`, message in plain language.
- **Relayer (#23):** the app sets the fee payer to `GET /v1/relay` → `relayer`, signs with the
  session key and posts the base64 tx. `POST /v1/relay/quick/deal` takes `quick_request_deal`
  (optionally after `close_quick_deal` of a finished deal) and returns the drawn deal;
  `POST /v1/relay/quick` takes `quick_predict` alone and returns both signatures, `correct` and
  `credited`. The settle is a second tx sent by the relayer, so the outcome is never signed by the
  player. Then `GET /v1/reveal/:setId/:leaf` answers 200.
- **Sponsored deposit:** `POST /v1/relay/deposit { tx }` takes `deposit` + `set_session` signed by
  the wallet, fee payer and rent payer = relayer, from the wallet's tUSDC ATA, which must already hold
  tUSDC (the faucet). It returns `RelayDepositResponse` (`createdAccount` says whether the relayer
  paid the PlayerAccount rent; it gets it back on `close_player_account`). So a judge with 0 SOL can
  play Quick: faucet, then this route, then the session key plays through the other relay routes.
  One sponsored account creation per wallet ever (409 `already_sponsored`), a few sponsored deposits
  per wallet and per IP per day (429 `wallet_limit` / `ip_limit`), a global daily cap on creations and on top-ups
  (429 `daily_cap`); 403 `no_tusdc` without faucet tUSDC; 403 `bad_session` unless the session
  expires between now + 60 s and now + 7 days.
- **Faucet (#57):** `POST /v1/faucet { wallet }` mints devnet tUSDC (creating the token account) and
  returns `FaucetResponse`; 429 `cooldown` also carries `nextClaimAt`. `GET /v1/faucet/status`
  says when the wallet can claim again (`null` = now).
- **Rooms (#24):** `GET /v1/rooms` lists public rooms, `GET /v1/rooms/code/:code` finds a private
  one, `GET /v1/rooms/:address` (and `/events`, SSE) gives `RoomState`. Every room tx is built by the
  app with fee payer = `RelayInfo.relayer` and signed by the session key: `POST /v1/rooms/private`
  (create + join, returns the code), `POST /v1/rooms/:address/join` (`code` for private rooms, then
  cosigner = relayer), `POST /v1/rooms/:address/pick` (`royale_commit` plus `side` and `salt`; the
  server reveals the pick after the window). The round's card stays at `/round`; its reveal opens once
  the settle tx is confirmed.
- **Admin (#25):** Sign In With Solana for `Config.authority` and wallets in `Config.admins` only:
  `POST /v1/admin/auth/challenge { wallet }` → `{ message }`, sign it, `POST /v1/admin/auth/verify
  { wallet, message, signature }` → `{ token }` (12 h), then `Authorization: Bearer <token>`;
  `POST /v1/admin/auth/logout` ends it. Reads:
  `/v1/admin/overview` (vault PnL, config, Royale settings, relayer / faucet / scheduler SOL),
  `/rooms`, `/sets` (Quick cards left), `/players`, `/log`. Actions are never signed by the server:
  `POST /v1/admin/actions/:action { params }` returns an unsigned tx with fee payer = the admin; the
  admin's wallet signs and sends it, then `POST /v1/admin/actions/:id/confirm { signature }` checks it
  onchain and logs it. `update_config` and `set_card_set_stake` are for the authority only.
- **Leaderboard and progress (#26):** `GET /v1/leaderboard?period=day|all&mode=all|quick|royale`
  gives `LeaderboardResponse` (points = right picks, then PnL; daily = UTC day, today by default).
  `GET /v1/players/:wallet/progress` gives `ProgressResponse`: all-time, today and per-mode points,
  accuracy and tUSDC PnL, current and best streak, rooms played and won, rank. Only results recorded
  from devnet count (Practice does not).
