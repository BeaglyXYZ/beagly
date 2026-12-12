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
- **Reveal:** the chart to T0+7d is the answer; T0+7d → T0+30d is `chartAfter`, shown apart as
  "what came after". RUN means "survived the first week", never "safe".
- **Verifiable:** every reveal includes the Merkle proof and the CardSet address, so the app can
  recompute leaf → root with `@beagly/shared` and compare it with the account on devnet.
- **Attribution:** every response with CoinGecko data carries `attribution` (`ATTRIBUTION`), so card
  responses are wrapped: `{ card, attribution }`, `{ reveal, attribution }`, `{ cards, expiresAt, attribution }`.
- Errors: `{ error: { code, message } }`, message in plain language.
