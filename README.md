# Beagly

A swipe game that trains new Solana traders to spot rugs on real tokens. Each card shows a real,
disguised Solana token as it looked 24 hours after its pool launched. You predict **RUG** (swipe
left) or **RUN** (swipe right), then the reveal plays what actually happened over the next 30 days
and points out the clue you missed. Every answer is committed on Solana before the card is shown,
and anyone can verify it.

Built for **Long Tail: a CoinGecko API Hackathon on Solana** (Consumer Apps track).

> Work in progress. This README grows with the product; the full version (screenshots, demo,
> "How CoinGecko API is used", "How Solana is used") lands before submission.

## Game modes

| Mode | How it works |
| --- | --- |
| Practice | Free, no wallet. Predict, see the outcome, learn the clue. |
| Quick | Predict against the house vault with devnet test USDC; settled in the same transaction. |
| Battle Royale | Rooms of 2–16 players. Everyone sees the same card; wrong predictions are eliminated; survivors split the pot. |

Players deposit once and get a session key, so swiping needs no wallet popup. Any Wallet
Standard wallet works (Phantom, Solflare, Backpack, ...). Formulas and architecture:
[`docs/design/game-modes.md`](docs/design/game-modes.md).

## Repository

| Path | What |
| --- | --- |
| `contract/` | Anchor program (devnet): card-set commitments, deposits and session keys, Quick, Battle Royale |
| `packages/beagly-client/` | TypeScript client generated from the IDL with Codama |
| `packages/shared/` | Hashing (matches the program), shared types, attribution |
| `backend/` | Hono API: CoinGecko data pipeline, card serving, relayer, rooms, admin API |
| `frontend/app/` | The game (Next.js) |
| `frontend/landing/` | Landing page (Next.js, static) |
| `docs/` | Research, decisions, team workflow |

## Getting started

Requirements: Node 24, pnpm 12, Rust + Anchor CLI (see `contract/CLAUDE.md`).

```sh
pnpm install
cp backend/.env.example backend/.env            # add your CoinGecko API key
cp frontend/app/.env.example frontend/app/.env.local
pnpm --filter @beagly/backend dev               # http://localhost:8787
pnpm --filter @beagly/app dev                   # http://localhost:3000
pnpm --filter @beagly/landing dev               # http://localhost:3001
pnpm lint && pnpm typecheck && pnpm test
```

## Data

On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com). Powered by
[CoinGecko API](https://www.coingecko.com/en/api). The CoinGecko API is called from the backend
only.
