# Submission checklist: Long Tail, Consumer Apps track

Read from the listing on 12 Dec 2026 (via `r.jina.ai`):
<https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data>, and the hackathon
page <https://superteam.fun/earn/hackathon/long-tail> ("Build window 1–15 Dec", "Results 22 Dec",
"Submissions close in 3d:9h:30m" at about 14:30 UTC on 12 Dec, which matches the deadline in
`docs/research/hackathon-rules-attribution.md`: **15 Dec 2026, 23:59 UTC = 16 Dec 06:59 WIB**).

Status key: **done** (seen in the repo or on devnet on 12 Dec), **missing**, **check**
(needs a human decision or a look outside the repo).

## 1. "What to submit" (listing)

| Requirement (listing wording) | Where Beagly meets it | Status | Owner |
| --- | --- | --- | --- |
| "A link to your live app or demo" | Backend live at `https://165-22-252-6.sslip.io` (13 Dec); the game app is still a placeholder on `main`, so there is no app to link. Issue #27 (deploy) | missing | Dimas, Izhar |
| "A public GitHub repo" | `BeaglyXYZ/beagly` is **PRIVATE** (`gh repo view`, 12 Dec). Must be made public before submitting; first re-check history for secrets. Checked on 13 Dec across all branches: no `.env` or keypair file was ever added (`git log --all --diff-filter=A`), no key-shaped string was ever added, and the real CoinGecko key and `SALT_MASTER_KEY` from `backend/.env` appear in no commit (`git log --all -S`). Re-run just before flipping | missing | Axel |
| "A demo video of up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link" | Issue #39 | missing | Izhar |
| README: "setup steps" | `README.md` → Run it | done | |
| README: "an .env.example (no real keys)" | `backend/.env.example`, `frontend/app/.env.example`, `frontend/landing/.env.example` | done, but see §4 | |
| README: "a short 'How Coingecko API is used' section" | `README.md` → How the CoinGecko API is used (5 endpoints + `/ping`, call counts from `dataset.api_calls`) | done | |
| README: "a 'How Solana is used' section" | `README.md` → How Solana is used, with devnet addresses checked by `getAccountInfo` | done | |
| README: "two to four screenshots or GIFs" | Placeholders with a TODO in `README.md` → Screenshots | missing | Izhar |
| README: "for an existing project, what was built from 1 Dec onwards" | Not an existing project: first commit 12 Dec 2026. Stated in `README.md` → Status | done | |
| "Coingecko API data attributed wherever it's shown, following the attribution guide" | `ATTRIBUTION` in `packages/shared`; rendered on the placeholder app screen. Every real game screen (card, reveal, Detective, share image) must render it near the data, ≥ 10 px, with no token-page link before the reveal | missing until the screens exist | Izhar |
| "Anything else, such as docs or a deck, goes in the repo" | `docs/` | done | |

## 2. Eligibility and "Not considered for prizes"

| Rule | Where Beagly stands | Status |
| --- | --- | --- |
| "Projects must be built during the hackathon" | All commits are from 12 Dec 2026 | done |
| "Coingecko API data must be a core part of the product" | Every card, answer and Detective hint comes from CoinGecko onchain endpoints | done |
| "The project must use Solana" | Anchor program on devnet; players will connect a wallet, deposit and sign | done (program); wallet flow in the app is missing (#33) |
| "Never commit API keys" | Key only in `backend/.env` (gitignored), read only by `backend/src/env.ts` | done |
| "Regional eligibility requirements" (excluded countries list) | Whether Indonesia is on the list is **not checked yet** (`docs/README.md` §4 item 8) | check, Axel |
| "Slides, mock-ups or a concept video without a working build" | The demo must show the real app end to end (card → swipe → reveal), not mockups | missing |
| "A template, starter or Builder Kit recipe with a new skin" | Not built on a recipe; no safety badge, no Buy/Watch/Avoid score (`hackathon-rules-attribution.md` §5) | done |
| "Fabricated results" | Every figure in the README cites a doc, the database or devnet | done |
| "One project, one track" | Consumer Apps only | check at submit |

## 3. What judges look for (listing), and the evidence to show

| Criterion | Evidence in the repo | Gap |
| --- | --- | --- |
| Usefulness ("Would someone use it next week?") | The why in the README; free Practice mode | Playtest with newcomers (#38) |
| Coingecko data at work | Endpoint table, 26,314 recorded calls, public rule recomputable from one endpoint | Cards must be visible in the app |
| Execution ("a judge can run it from the README") | Run it section; unit tests pass without keys | Hosted app; a judge without a CoinGecko key cannot build the dataset, so the hosted app matters |
| Solana integration | Program, Merkle commitments, SlotHashes draws, session keys, relayer, devnet addresses, four published card sets, live rooms and Quick settles | "Verified on Solana" panel (#36) |
| Design and demo ("clear 3-minute story") | | Video (#39), screenshots |
| Track lens: "could someone new to crypto use it without help?" | Practice needs no wallet | Onboarding (#29), usability pass (#38) |

## 4. Repo issues found while writing the README

- `backend/.env.example` still lists `AI_API_KEY` under "Detective (AI)", but the Detective uses no
  LLM (decision 12 Dec), and `ARENA_MINT`, `TREASURY_ADDRESS`, `FAUCET_*` come from the old Arena
  design. Owner: Dimas (raise in a Human API thread, not patched here).
- The message to CoinGecko in `docs/team/coingecko-policy.md` §4 still says "rugged within 30 days";
  the answer horizon is now 7 days (R6v1). Update before sending, if not sent yet.
- Root `CLAUDE.md` says the storage policy includes a "purge script"; `coingecko-policy.md` says the
  purge script is deferred by Axel. The README follows `coingecko-policy.md`.
- The 24-hour refresh job and encrypted hosted Postgres in `coingecko-policy.md` are not built yet;
  the README describes them as policy, in progress.
- API Terms ask for a user agreement / disclaimer in the product (`hackathon-rules-attribution.md`
  §4). The README has a one-line disclaimer; the app needs one too. Whether judges need a Terms page
  is not proven.

## 5. Final steps (each needs Axel's approval)

- [x] Card sets published on devnet; add their addresses to the README devnet table
- [ ] App deployed; live link in the README and the submission
- [ ] Screenshots/GIFs in `docs/screenshots/`, README placeholders replaced
- [ ] Demo video (≤ 3 min) uploaded, link in the README
- [ ] README Status table updated to what is merged at submit time; call counts re-read from
      `dataset.api_calls`
- [ ] Repo made public after a last secret check
- [ ] Excluded-countries list checked
- [ ] Form text ready in `docs/submission.md`; fill its TODOs
- [ ] Submit on Superteam Earn, Consumer Apps track, before 15 Dec 2026 23:59 UTC: live app link,
      repo link, video link

## 6. Build in public on X (drafts only, nothing posted)

The listing asks: "Share your progress on X and tag @coingecko_api and @superteam". Rules for every
post: say "built with CoinGecko API", never "partner", "official" or "endorsed"; call Beagly a
prediction game; RUN is "survived the first week", never "safe"; every number must be one the
README cites; no screenshots of the real token behind a card.

1. **The rule (now, nothing to wait for).**
   > We're building a swipe game that trains new Solana traders to spot rugs on real tokens. First
   > step: a public RUG/RUN rule anyone can recompute from one @coingecko_api endpoint. RUG = price
   > below 10% of day one, or under $100 of volume on each of the last 3 days before day 7.
   > #LongTail @superteam
2. **The finding (now).**
   > We tested whether day-one data can tell a rug from a survivor, on 1,013 real Solana tokens
   > (@coingecko_api onchain OHLCV). At 30 days: no better than always guessing RUG. At 7 days: a
   > simple model reaches 74.8% vs a 64% base rate. So our cards ask about the first week. RUN
   > means "survived the week", not "safe".
3. **Onchain commitment (now, link the program on Explorer).**
   > Every answer is locked on Solana before a card is dealt: a Merkle root per card set, cards
   > drawn by the program from SlotHashes, each reveal checked by a proof. Live on devnet: <Explorer
   > link to 96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm>
4. **First playable card (when the app shows one).** Screenshot of a card + reveal, with the
   attribution line visible.
5. **Submission (after submitting).** Demo video + repo link.

Who posts, from which account, and when: TODO (Axel).
