# Beagly

A swipe game that trains new Solana traders to spot rugs on real tokens, at no cost. A card shows
a real, disguised Solana token as it looked when its pool was 24 hours old (T0+24h). The player
swipes RUG or RUN. The answer is what happened by T0+7d (rule R6v1, `docs/research/horizon-study.md`);
the reveal plays the chart to T0+7d, shows what came after (to T0+30d) as a separate, non-answer
part, and names the clue they missed. RUN means "survived the first week", never "safe".
 The answer for every card is locked on Solana before the card is shown, and anyone can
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
   **After the reveal the token is no longer disguised**: show its name and symbol, contract
   address (CA), pool address, launch date, and links to its GeckoTerminal token and pool pages
   (`https://www.geckoterminal.com/solana/tokens/<CA>`, `.../solana/pools/<pool>`), plus the
   coingecko.com coin page only when the pool has a `coingecko_coin_id`. Memecoins rarely do.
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
11. **All team communication goes through Human API** (Axel, 12 Dec 2026). Every update,
    discussion, question and request for help is a Human API message, not WhatsApp/Discord/DM.
    Required updates: PR opened (`review` to the reviewer, thread `beaglyxyz/beagly#<PR>`), PR merged
    or pushed to `main` (`done`, thread `beaglyxyz/beagly:main`), blocked or need help (`question`),
    IDL change (`beagly:idl`), API change (`beagly:api-contract`), deploy (`beagly:deploy`). When
    Claude finishes one of these steps it sends the message itself (or drafts it and asks first, per
    the user's setting). Details: `docs/team/human-api-workflow.md`.
12. **Everything in the repo that ships is in English** (Axel, 12 Dec 2026): code, identifiers,
    comments, README, CLAUDE.md files, UI copy defaults, commit messages, PR titles and bodies.
    Only team-internal planning notes in `docs/` may stay in Indonesian.

## Who owns what

| Area | Owner | Stack |
| --- | --- | --- |
| `contract/`, `packages/beagly-client`, hash scheme in `packages/shared` | Axel (`Lexirieru`) | Anchor 1.2.2, LiteSVM, Codama |
| Data pipeline, RUG/RUN rule, Detective (rules + statistics, no LLM) | Axel | Node 24, CoinGecko API |
| `backend/` server: database, card API, relayer, rooms, admin API, deploy | Dimas (`dimasriat`) | Node 24, Hono, Zod, Postgres, @solana/kit |
| `frontend/app` (game), `frontend/landing` (landing page), product name, branding, demo video | Izhar (`izhharfarhan`) | Next.js 16, React 19.3, Tailwind 4, @solana/react |

A gap in someone else's area is raised with them in a Human API thread, not patched from yours
(rule 11).

## Shape of the system

```
frontend/app (Next.js)  ── REST ──>  backend (Hono)  ── x-cg-pro-api-key ──>  CoinGecko API (onchain)
   │  wallet + session key           │  Postgres: tokens, snapshots, outcomes, deals, rooms
   │  verifies Merkle proofs         │  relayer (fee payer + reveal), room worker, admin API
   └──── devnet RPC (read) ────>  Beagly program (Anchor, devnet) <── relayer / admin txs
                     Config · CardSet{merkle_root} · PlayerAccount · HouseVault · Room
```

Devnet is live: program `96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm`, tUSDC
`ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk`, config `FjUxephZhHxPuhZo5xkiQ8cGNC6JipY2kW8u4x5E4vXK`.
All addresses and parameters: `contract/CLAUDE.md` "Devnet state".

- **Practice**: no wallet, picks offchain, every answer checkable against the onchain root.
- **Quick**: predict against the house vault, settled right after by the relayer in a separate transaction (devnet tUSDC).
  The stake is fixed per card (set by admins per card set); the player only swipes RUG or RUN.
  Scrolling past a card skips it at no cost; a skipped card is never shown again.
- **Battle Royale**: rooms of 2–16 players, elimination; timing and room rules set by admins.
  No skipping in a room: no prediction before the timer ends counts as wrong.

Beagly is a **RUG/RUN prediction game**, not gambling: describe it that way in code, docs and UI.
Players deposit once and swipe with a session key (no wallet popup per swipe). Formulas and
architecture: `docs/design/game-modes.md`. Admin wallets are listed onchain and use `/admin`.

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
`docs/team/coingecko-policy.md` (refresh ≤ 24h, encrypted; the purge script waits for Axel's go after the hackathon).

## Per-directory notes

| | |
| --- | --- |
| `contract/CLAUDE.md` | program, accounts, hash scheme, tests, devnet deploy. **Load the `solana-dev` skill first** |
| `backend/CLAUDE.md` | CoinGecko pipeline, card serving, rounds, sponsor, Detective |
| `frontend/CLAUDE.md` | the two Next.js apps; `frontend/app/CLAUDE.md` (game) and `frontend/landing/CLAUDE.md` |
| `packages/shared/CLAUDE.md` | hashing and constants that must match the program |
| `packages/beagly-client/CLAUDE.md` | Codama-generated program client |
| `docs/CLAUDE.md` | research, decisions, issue plan |
