# contract/

Owner: Axel. Anchor workspace for the `beagly` program, deployed to Solana **devnet**.
Design and every decision behind it: `docs/research/solana-design.md` (read it first).
A compiled prototype of all 10 instructions is in `docs/research/prototype/beagly-prog/` with
its IDL; port from it, do not copy it blind (names, seeds and checks must be reviewed).

```sh
NO_DNA=1 anchor build          # also runs cargo test; first build ~2 min
cargo test                     # LiteSVM tests in programs/beagly/tests
pnpm idl:sync                  # target/idl/beagly.json → packages/beagly-client (commit it)
```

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

- Accounts: `Config` (authority, admin list, relayer, tUSDC mint, house edge, fee, limits, pause
  per mode), `RoyaleSettings` (admin-set timing and room rules), `CardSet { merkle_root, kind,
  p_rug, used bitmap }` (published before any card is dealt), `PlayerAccount` (internal balance +
  session key with expiry and limit), `HouseVault`, `QuickDeal`, `Room`, `RoomPick`.
- Cards are drawn by the program from `SlotHashes`. The operator cannot choose cards or change
  outcomes. Quick cards are used once globally (`used` bitmap) because a revealed outcome is public.
- Reveal is a Merkle proof per card against the committed root. No outcome is readable onchain
  before its reveal, and nothing is emitted that leaks it.
- **Deposit once, then session key.** Deposit + `set_session` is one wallet signature. A session
  key can only place predictions from the internal balance, within its limit and expiry. It can
  never withdraw or transfer. Withdraw is signed by the main wallet only.
- **Quick:** `quick_predict` + `reveal_card` + settle in one transaction built by the relayer. Payout
  multiplier `(1 − h) / p_side`; max liability ≤ 1% of free vault; `claim_timeout` if the
  relayer withholds a reveal.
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
