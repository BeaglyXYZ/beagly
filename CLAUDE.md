# Beagly

A swipe game that trains new Solana traders to spot rugs on real tokens, at no cost. A card shows
a real, disguised Solana token as it looked when its pool was 24 hours old (T0+24h). The player
swipes RUG or RUN. The reveal plays what actually happened up to T0+30d and names the clue they
missed. The answer for every card is locked on Solana before the card is shown, and anyone can
check it.

Built for **Long Tail: a CoinGecko API Hackathon on Solana**, Consumer Apps track (Superteam Earn).
"Beagly" is the repo name; the product name is still open (Izhar). The internal brief is
`brief.md` (Indonesian, gitignored); the research behind every decision is in `docs/research/`.
Read `docs/README.md` before proposing scope.

## Rules that are never broken

1. **No push to `main`, merge or deploy without Axel's approval, every time.** Approval for one
   action does not carry to the next. `main` is the only long-lived branch (no `develop`). One
   branch = one PR to `main` (one issue, or a few closely related ones); `git pull --rebase origin main` before every push. See
   `docs/team/git-workflow.md`.
2. **No secrets in the repo.** Only `.env.example` files are committed. The CoinGecko key lives
   in `backend/.env` and is only ever read by `backend/src/env.ts`. A leaked key disqualifies the
   entry. Solana keypairs (deployer, program, round authority, sponsor) never enter the repo.
3. **CoinGecko is called from the backend only.** Never from the browser, never with a
   `NEXT_PUBLIC_` key.
4. **No answer leaks.** Every number on a card is the T0+24h value. Never show today's value
   (holders, reserve, security flags, GT score, fdv, links to the token's page) on an unrevealed
   card. The outcome is never readable onchain or over the API before the round closes.
5. **No fabricated data.** Every figure in the UI or the Detective comes from a recorded API
   response and can be traced to its source. A figure we could not read is shown as unknown,
   never as zero.
6. **Claims need data seen in this session** (test output, tx on Explorer, API response). If it
   was not seen, write "not proven yet".
7. **Integration test and load test locally before every push**, and report the results. A test
   that could not run is reported as not run, with the reason.
8. **Attribution on every screen that shows CoinGecko data** (`ATTRIBUTION` in `@beagly/shared`).
9. **Scope is chosen for product quality and the judging criteria, never cut because of the
   deadline.** P0/P1/P2 is build order, not a cut list.
10. **The cards are real data and the outcomes are computed, never hand-picked.** The RUG/RUN
    rule is public, versioned (`rule_version`) and anyone can recompute it from CoinGecko data.

## Who owns what

| Area | Owner | Stack |
| --- | --- | --- |
| `contract/`, `packages/beagly-client`, hash scheme in `packages/shared` | Axel (`Lexirieru`) | Anchor 1.2.2, LiteSVM, Codama |
| `backend/`, dataset pipeline, RUG/RUN rule, Detective | Dimas (`dimasriat`) | Node 24, Hono, Zod, Postgres, @solana/kit |
| `frontend/app` (game), `frontend/landing` (landing page), product name, branding, demo video | Izhar (`izhharfarhan`) | Next.js 16, React 19.3, Tailwind 4, @solana/react |

A gap in someone else's area is raised with them (Human API thread or issue), not patched from
yours. Team chat goes through Human API: see `docs/team/human-api-workflow.md`.

## Shape of the system

```
frontend/app (Next.js)  ── REST ──>  backend (Hono)  ── x-cg-pro-api-key ──>  CoinGecko API (onchain)
   │  wallet (Wallet Standard)       │  Postgres: tokens, snapshots, outcomes, rounds, picks
   │  verifies Merkle proofs         │  round worker, sponsor co-sign (fee payer)
   └──── devnet RPC (read) ────>  Beagly program (Anchor, devnet) <── round authority txs
                                     CandidateSet{merkle_root} · Round · PlayerEntry · vault
```

- **Practice**: no wallet, picks offchain, every answer checkable against the onchain root.
- **Ranked**: wallet-signed picks onchain, no stake (Daily Challenge, leaderboard).
- **Arena**: sealed picks + parimutuel pool of non-transferable onchain points, never money or
  tokens, because the API Terms ban gambling (`docs/team/coingecko-policy.md`).

## Workspace

pnpm workspaces + Turborepo; Biome lints TS/JSON/CSS from the root. Rust is formatted with
`cargo fmt`.

```sh
pnpm install
pnpm --filter @beagly/backend dev      # needs backend/.env (copy .env.example)
pnpm --filter @beagly/app dev          # the game, :3000, needs frontend/app/.env.local
pnpm --filter @beagly/landing dev      # landing page, :3001
pnpm contract:build                    # anchor build (Rust toolchain, see contract/CLAUDE.md)
pnpm --filter @beagly/contract idl:sync  # IDL → packages/beagly-client (commit the result)
pnpm lint && pnpm typecheck && pnpm test
```

Commits are small and conventional, scoped by area: `feat(backend): ...`, `fix(contract): ...`,
`docs: ...`. Branch name `<area>/<issue>-<slug>`. CoinGecko data storage follows
`docs/team/coingecko-policy.md` (refresh ≤ 24h, encrypted, purge script).

## Per-directory notes

| | |
| --- | --- |
| `contract/CLAUDE.md` | program, accounts, hash scheme, tests, devnet deploy |
| `backend/CLAUDE.md` | CoinGecko pipeline, card serving, rounds, sponsor, Detective |
| `frontend/CLAUDE.md` | the two Next.js apps; `frontend/app/CLAUDE.md` (game) and `frontend/landing/CLAUDE.md` |
| `packages/shared/CLAUDE.md` | hashing and constants that must match the program |
| `packages/beagly-client/CLAUDE.md` | Codama-generated program client |
| `docs/CLAUDE.md` | research, decisions, issue plan |
