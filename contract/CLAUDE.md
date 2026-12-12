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

- Accounts: `GlobalConfig`, `CandidateSet { merkle_root }` (published before any draw),
  `Round` (status machine AwaitingDraw → Open → Closed → Settled / Cancelled), `PlayerEntry`,
  per-round token vault (Arena).
- The program draws the cards itself from `SlotHashes` at a `seed_slot` fixed at round
  creation. The operator cannot choose cards or change outcomes.
- Reveal is a Merkle proof per card against the committed root, only after `close_ts`. No
  outcome is readable onchain before that, and nothing is emitted that leaks it.
- Picks: one transaction for all cards (`u16` bitmask). Ranked: plain. Arena: sealed
  (`sha256` commitment), revealed after close.
- Arena payout: parimutuel per card, fee only from the losing side. Nobody right → refund;
  everyone right or one player → stake back; not revealed by `settle_deadline` → anyone can
  cancel and everyone is refunded.
- The backend's sponsor key pays fees and rent so players need no devnet SOL.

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
