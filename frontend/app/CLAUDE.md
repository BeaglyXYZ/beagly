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
(time-lapse chart day 1 → day 30, real name revealed) → lesson card (why / the clue you
missed) → progress (streak, accuracy, share) → leaderboard and Daily Challenge.

## Rules

- **Never call CoinGecko from the browser.** All data comes from the backend
  (`NEXT_PUBLIC_API_URL`). No secret ever goes in a `NEXT_PUBLIC_` variable.
- **Attribution on every screen with data**: `ATTRIBUTION` from `@beagly/shared`. Before the
  reveal, no link may point to the token's or pool's page.
- **Verified on Solana panel** (Practice, no wallet): read `CandidateSet.merkle_root` and the
  round from devnet with `@beagly/client`, recompute the leaf and root from the backend's proof
  with `@beagly/shared`, show match + Explorer links.
- Wallet: Wallet Standard via `@solana/kit-plugin-wallet` + `@solana/react` (not
  `@solana/wallet-adapter-*`). Load the wallet provider only on Ranked/Arena routes. Player
  transactions are co-signed by the backend sponsor, so players need no SOL.
- Every number on a card is tappable and shows its source. Unknown is "—", never 0.
- Layout and size changes animate smoothly and respect `prefers-reduced-motion`.
