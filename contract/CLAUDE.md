# contract/

**Always load the `solana-dev` skill before any work in this folder** (design, code, tests, deploy, upgrade,
review), and follow it, including its security checklist before every devnet deploy or upgrade. Install it with
`npx skills add https://github.com/solana-foundation/solana-dev-skill`.

Owner: Axel. Anchor workspace for the `beagly` program, deployed to Solana **devnet**.
Design and every decision behind it: `docs/research/solana-design.md` (read it first).
The throwaway prototype in `docs/research/prototype/beagly-prog/` is superseded by this program;
read it for history only.

```sh
NO_DNA=1 anchor build          # first build ~2 min; always rebuild before cargo test (tests load the .so)
pnpm test                      # anchor build + cargo test: LiteSVM tests in programs/beagly/tests
pnpm test:e2e                  # anchor build + tests-e2e/*.e2e.test.ts on an embedded Surfpool surfnet
pnpm idl:sync                  # target/idl/beagly.json → packages/beagly-client (commit it)
```

From the repo root: `pnpm contract:test`, `pnpm contract:e2e`.

## Toolchain (verified 12 Dec 2026)

Working combination, proven with `anchor build` + `cargo test` (template test passes):

- **Anchor CLI 1.0.2** (`avm use 1.0.2`), which builds with platform-tools **v1.52**.
- Crates `anchor-lang` / `anchor-spl` **1.2.2** (a `1.0.2` requirement resolves to 1.2.2 anyway,
  and pinning `=1.0.2` fails to build). The CLI prints a version-mismatch WARNING: expected.
- `litesvm = "0.10.0"` for tests; Rust pinned to 1.89.0 in `rust-toolchain.toml`; Solana CLI 3.0.13.

Do **not** add `anchor_version = "1.2.2"` to `Anchor.toml` yet: it switches avm to CLI 1.2.2,
which builds with platform-tools v1.57, and LiteSVM 0.10 rejects that `.so`
(`InvalidAccountData` in `add_program`). LiteSVM 0.18 needs rustc 1.97. Moving the whole
toolchain forward is a deliberate task (see issue A1), not a side effect.

- `anchor-spl` with default features (it needs exactly one of `solana-v3`/`solana-v4`).
- Hashing: `solana-sha256-hasher` with feature `sha2` (host tests need it; SBF uses the syscall).
- Commit `Cargo.lock`. The surfpool CLI here is 1.0.0 (no v1 transactions); integration tests
  use the embedded `@solana/surfpool` npm package instead.

## Program shape

Full design: `docs/design/game-modes.md`. Beagly is a RUG/RUN prediction game; name things that way.

- Accounts: `Config` (authority, admin list, relayer, tUSDC mint, Quick params, pause per mode),
  `RoyaleSettings` (admin-set timing and room rules), `CardSet { merkle_root, kind, p_rug, stake,
  used bitmap }` (published before any card is dealt), `PlayerAccount` (internal balance + session
  key with expiry and limit), `HouseVault`, `QuickDeal`, `Room` (sealed picks live in
  `Room.commits`; there is no `RoomPick` account).
- Instructions by area (`src/instructions/`): admin (`init_config`, `add_admin`, `remove_admin`,
  `set_relayer`, `transfer_authority`, `update_config`, `set_pause`), card sets (`publish_card_set`,
  `set_card_set_stake`), Practice (`reveal_card`), player (`deposit`, `set_session`,
  `revoke_session`, `withdraw`, `close_player_account`), Quick (`fund_house`, `withdraw_house`,
  `quick_request_deal`, `quick_draw`, `quick_predict`, `quick_settle`, `quick_claim_timeout`,
  `close_quick_deal`), Battle Royale (`set_royale_settings`, `schedule_room`,
  `create_private_room`, `join_room`, `start_room`, `royale_draw`, `royale_commit`,
  `royale_reveal_pick`, `royale_settle_round`, `cancel_room`, `royale_claim`, `close_room`).
- Outcome encoding is **0 = RUN, 1 = RUG** (matches `hash.ts`).
- Draws are two-step: a request records `seed_slot = slot + 1`; a permissionless draw later uses the
  hash of the first slot `>= seed_slot` in SlotHashes (read raw by address).
- Cards are drawn by the program from `SlotHashes`. The operator cannot choose cards or change
  outcomes. Quick cards are used once globally (`used` bitmap) because a revealed outcome is public.
- Reveal is a Merkle proof per card against the committed root. No outcome is readable onchain
  before its reveal, and nothing is emitted that leaks it.
- **Deposit once, then session key.** Deposit + `set_session` is one wallet signature. A session
  key can only place predictions from the internal balance, within its limit and expiry. It can
  never withdraw or transfer. Withdraw is signed by the main wallet only.
- **Quick:** the stake is fixed per card set (`CardSet.stake`, snapshotted into each deal).
  `quick_request_deal(count)` deals 1..=5 cards; a deal expires after `quick_deal_ttl_secs` and
  unpredicted cards are skipped for good (no money moves, no timeout). `quick_predict(card, side)`
  + `quick_settle` (Merkle reveal) run in one transaction signed by the session key with the
  relayer as fee payer. Payout `stake × (1 − h) / p_side`; profit liability ≤ `max_liability_bps`
  of the free vault; `quick_claim_timeout` pays as right if the relayer withholds a reveal.
- **Battle Royale:** elimination. Picks are sealed (`sha256` commitment) then revealed. All wrong
  in a round = round void. `rounds_max` reached = pot split evenly among survivors (everyone right
  means everyone gets their entry back minus fee; the house never tops up a room). Fewer than 2
  players at start, or stuck past the deadline = anyone can cancel and entries are refunded.
- Admin instructions check the onchain admin list; only the authority edits that list.
- The relayer (backend sponsor key) pays fees and rent so players need no devnet SOL.

## Rules

- **Hash bytes are a contract with TypeScript.** `src/hashing.rs` and
  `packages/shared/src/hash.ts` share golden vectors; a change to one changes both in the same PR.
- Checked math only; every account validated (owner, seeds, signer, mint). Run the security
  checklist in the `solana-dev` skill before each devnet deploy.
- **Keypairs never enter git**: program keypair and deployer live outside the repo
  (`~/.config/beagly/`, `~/.config/solana/beagly-deployer.json`). `target/` is ignored.
- The program ID in `declare_id!`, `Anchor.toml` and the IDL must agree (`anchor keys sync`).
  The current ID is a placeholder from `anchor init`.
- Deploy to devnet only with Axel's approval, after `cargo test` passes; record the tx and
  program ID in the PR.

## Tests and measured compute

- LiteSVM (`programs/beagly/tests/`): one file per area, shared harness in `tests/common/mod.rs`
  (synthetic SlotHashes, Merkle `TestSet`, event decoding). 89 tests at the last run.
- End-to-end (`tests-e2e/`): `@solana/surfpool` 1.10 embedded (offline), the program from
  `target/deploy/beagly.so`, real transactions through `@beagly/client` + `@solana/kit`. The harness
  rewrites the ProgramData upgrade authority to a test key (Surfpool deploys with a placeholder),
  creates a test USDC mint and moves time/slots with Surfpool time travel. 12 tests at the last run.
  Surfpool's SlotHashes only holds the slots it produced, so draws use the first slot `>= seed_slot`.

Compute units measured on 12 Dec 2026 (LiteSVM / surfnet):

| Instruction(s) | CU | Tx size |
| --- | --- | --- |
| `reveal_card`, depth 14 | 9,001 / 9,001 | |
| `deposit` + `set_session` | not measured / 23,501 | 577 B |
| `quick_predict` + `quick_settle`, depth 7 | 48,037 / 41,976 | 887 B |
| `quick_predict` + `quick_settle`, depth 14 | 49,548 / 43,471 | 1,109–1,111 B (limit 1,232) |
| `royale_settle_round`, continuing | 23,176 / 23,394 | |
| `royale_settle_round`, finishing (payout split) | 31,447 / 25,596 | |
| `royale_settle_round`, 16 players, depth 14 | 24,900 / not measured | |
