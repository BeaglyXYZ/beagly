# frontend/app/ (`@beagly/app`)

The game itself. Owner: Izhar. Next.js 16 (App Router), React 19.3, Tailwind 4. **Read `AGENTS.md` first**:
this Next.js version differs from older docs; its guides are in `node_modules/next/dist/docs/`.

```sh
cp .env.example .env.local
pnpm --filter @beagly/app dev     # http://localhost:3000, backend on :8787
```

## What it is

A phone-first swipe game for people new to crypto. Track lens: "could someone new to crypto use
it without help?" Plain language, no jargon, no ten-tab dashboards.

Screens: onboarding (Practice without a wallet first) → card feed (vertical, one token per card,
disguised as "Token #4821") → optional Detective → swipe left RUG / right RUN → reveal
(chart to day 7 = the answer, then "what came after" to day 30 shown apart; RUN means
"survived the first week", never "safe") → identity (name, symbol, CA with copy button, pool,
launch date, GeckoTerminal token + pool links, coingecko.com link only when the token has a coin
id) → lesson card (why / the clue you missed, from the Detective) → progress (streak, accuracy, share) → leaderboard and Daily Challenge.

## Rules

- **Never call CoinGecko from the browser.** All data comes from the backend
  (`NEXT_PUBLIC_API_URL`). No secret ever goes in a `NEXT_PUBLIC_` variable.
- **Attribution on every screen with data**: `ATTRIBUTION` from `@beagly/shared`. Before the
  reveal, no link may point to the token's or pool's page; after the reveal, link both on
  GeckoTerminal (root CLAUDE.md rule 4).
- **Verified on Solana panel** (Practice, no wallet): read `CandidateSet.merkle_root` and the
  round from devnet with `@beagly/client`, recompute the leaf and root from the backend's proof
  with `@beagly/shared`, show match + Explorer links.
- Wallet: Wallet Standard via `@solana/kit-plugin-wallet` + `@solana/react` (not
  `@solana/wallet-adapter-*`). Load the wallet provider only on Quick/Battle Royale/admin routes.
  The player deposits tUSDC once and registers a session key (one signature); after that every
  swipe is a prediction signed by the session key and relayed by the backend, so there is no
  wallet popup per swipe and no SOL needed. Withdraw always asks the main wallet.
- Beagly is a RUG/RUN prediction game: use prediction wording in the UI, never betting/casino wording.
- `/admin` opens only for wallets on the onchain admin list (the backend checks it too): Battle
  Royale timing and rules, room schedule, Quick limits, vault, pause, admin log.
- Every number on a card is tappable and shows its source. Unknown is "—", never 0.
- Layout and size changes animate smoothly and respect `prefers-reduced-motion`.
