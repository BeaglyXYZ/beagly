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
pnpm deploy:devnet             # SBPFv3 build + first deploy (upgradeable), see "Upgrades"
pnpm upgrade:devnet            # SBPFv3 build + upgrade in place, see "Upgrades"
pnpm upgrade-authority:show    # program id, upgrade authority, data length, last deploy slot
pnpm devnet:init <subcommand>  # tUSDC mint, Config, house funding, card sets, see "Devnet init"
pnpm devnet:smoke quick|royale|all [--dry-run]  # one Quick game + one room on devnet, see "Devnet smoke"
pnpm devnet:sweep [--once|--dry-run] [--interval 20]  # settles every unsettled Quick prediction, see "Settle sweeper"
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
  is signed by the session key (relayer as fee payer); `quick_settle` (Merkle reveal) follows in a
  separate transaction from the relayer / sweeper, so the client never holds the answer before it
  predicts. The program also accepts both in one transaction (LiteSVM tests use that), but that
  is not the app flow. Payout `stake × (1 − h) / p_side`; profit liability ≤ `max_liability_bps`
  of the free vault; `quick_claim_timeout` pays as right if the relayer withholds a reveal.
- **Battle Royale:** elimination. Picks are sealed (`sha256` commitment) then revealed. All wrong
  in a round = round void. `rounds_max` reached = pot split evenly among survivors (everyone right
  means everyone gets their entry back minus fee; the house never tops up a room). Fewer than 2
  players at start, or stuck past the deadline = anyone can cancel and entries are refunded.
  Room ids are split at `PRIVATE_ROOM_ID_MIN` = 2^63 (`constants.rs`; exported exactly by
  `@beagly/client`, not via the IDL because Codama rounds it): `schedule_room` takes ids below it
  (the backend uses `startTs*4 + index`), `create_private_room` ids at or above it, else
  `RoomIdOutOfRange`. The Room PDA is seeded by its id, so without the split a player could
  create a private room on a scheduled room's predictable id first and block it.
- Admin instructions check the onchain admin list; only the authority edits that list. Anything
  that bounds what the house can lose is authority-only: `update_config`, `publish_card_set`
  (the publisher knows a Quick set's answers and sets `p_rug_bps`) and `set_card_set_stake`.
  Any admin may `set_pause`, `fund_house`, `set_royale_settings` and schedule rooms; pausing only
  stops new play, never settles, claims or withdrawals.
- The relayer (backend sponsor key) pays fees and rent so players need no devnet SOL.

## Rules

- **Hash bytes are a contract with TypeScript.** `src/hashing.rs` and
  `packages/shared/src/hash.ts` share golden vectors; a change to one changes both in the same PR.
- Checked math only; every account validated (owner, seeds, signer, mint). Run the security
  checklist in the `solana-dev` skill before each devnet deploy.
- **Keypairs never enter git**: the deployer lives in `~/.config/beagly/deployer.json`, the
  program keypair in `target/deploy/beagly-keypair.json` (ignored, like all of `target/`).
- The program ID in `declare_id!`, `Anchor.toml` and the IDL must agree (`anchor keys sync`).
  The program keypair is backed up at `~/.config/beagly/program.json`.
- Deploy to devnet only with Axel's approval, after `cargo test` passes; record the tx and
  program ID in the PR.

## Devnet state (13 Dec 2026)

Live and upgradeable. Re-check any time with `pnpm devnet:init status` (read-only).

| What | Value |
| --- | --- |
| Program | `96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm` (SBPFv3, 687,744 bytes, sha256 `de39c613…aeae56e`, upgraded at slot 532455952: authority-only money admin #89, room id ranges #91) |
| ProgramData | `8jctigPait3mmnUiRGVikQFyjNGc5WGho4FkacXvqjbn` |
| Upgrade authority | deployer `2nWSXhWEXp3pgF2Wsg8BtuJ56XYgcuherbneN6CNzU3o` (`~/.config/beagly/deployer.json`), not final |
| Deploy tx | `hvjji6KDhMXtXKVsMsRY3oN736VNHJyRKi5oLsqkHEXmxqrGr2R6UoDwUTJ8wx5KipZeapUh1zLMA4bpZrcG227` (first deploy, slot 532283537) |
| Last upgrade tx | `5QRXzMUAs7sxQFNXvbajMc8wnVyZYAUaWoA57LPPfe7g3je4PakEnAmyY4dFyGUJ74eZdPCW2zBZB1TRA8KVFgr2` (13 Dec 2026), ProgramData extended by 10,240 bytes first. Checked after it by simulation on devnet: `update_config` by the scheduler admin → `Unauthorized` (6000), by the authority → ok; `schedule_room` with id 2^63 → `RoomIdOutOfRange` (6052), a public id → ok |
| tUSDC mint (6 decimals) | `ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk`, mint authority = backend server faucet key `7aNxiqDVX2VWeR8RBZRJzWrWDZ5NStWs56cHnwvB6meS` (generated on the server, #57; private key never left it), moved from the old faucet key `AVHm4MLN5TGbwh4tfXSQ9DwXF68oo2RfGsfiPfhiVQK8` by tx `2Sq7UB2r17iDS4FRs2Qcbxt9Br25uVAUd9nvQCqPGqUmBUccMxbtZyzdvZHyfncnKYdG41tnPgKbwEuMHqutgtTt` (13 Dec 2026); first hand-over from the config authority: tx `53ixg1eAFzV29KFTQ97SmG1KwpPuepLNGEjAkr7Hf68XmWTa69xxmKv72w9F2SxXGtbpV63m5pN3GQ2KSADvg1LR`. `fund-house` can no longer mint tUSDC from this machine |
| Config | `FjUxephZhHxPuhZo5xkiQ8cGNC6JipY2kW8u4x5E4vXK` |
| Config authority and admin | `D2QBMU7MQbS5nysejLHnL27P7cadUV11pYh9mnDshZAK` (`~/.config/beagly/authority.json`) |
| Relayer (Config.relayer) | `5Xdf5re29oJpuvtxXxW7g1kK1TUZkSxWswLcfjkZtqh7`, the backend server's key (#23), set by `set_relayer` tx `ug5XNWF28wYvWGVpK6FJpqXwFprJS5e6stVAwBRBXgLAerzD6PT3rMMkmKk6AX7FAHjhDKttzioJ4VmQUtZAf1a` (13 Dec 2026). The old relayer `J49fi2CimwFUZv8nA2nMByZyfYtEqWfptQun3QhsCfH2` (`~/.config/beagly/relayer.json`) still pays fees for `devnet:smoke`, which only needs Config.relayer for private rooms |
| Room scheduler (admin) | `8YAtjhrTdaf3GT7UTumJqLw68ua8iDEnaiEwXEb2G4Wk`, the backend room worker's own key (#24), schedules public rooms from `RoyaleSettings`. Added by `add_admin` tx `dZdhc64m34LM6xTnLdk62BC6QefTP7kPJicfYFCiaWTzVDtxncDUqzu4zEC95QsS8LYQigYQxvi2YSStdDWNkgD` (13 Dec 2026), funded 1 SOL for room rent. Separate from the relayer on purpose: an admin can `set_pause`, `set_royale_settings`, schedule rooms and `fund_house`, and the relayer co-signs transactions players build |
| House vault token account | `EhpU2P7cSrHTDR168cbJeW2bsL4AdjR3NetjF8K1Xs1E`, funded 10,000 tUSDC |
| Quick params | house edge 300 bps, max liability 100 bps, daily limit 500 tUSDC, reveal timeout 300 s, deal TTL 7,200 s |
| Royale settings | pick 15 s, reveal 15 s, 10 rounds, 2–16 players, fee 200 bps, entries 1 / 5 / 10 tUSDC |
| Card set 1, Practice | `DDR33YoKpTrAR4jyqnKPMstbo1jfpmBjoBrv9UP1s5yS`: 600 cards, depth 10, R6v1, 50:50, root `a6253c70…ad1f83d`, tx `4NeHJ1NM1wtUV2Xh4cJRSXx2hyqjrUcttT5X7hGMjxYbTdMt5vwkYgShViMChk5SLo4ksGG5oJkGwu9kbd9WhaBD` |
| Card set 2, Royale | `FNPHCdBmsAciJuFPnwxLBJsgFA4GW9UDyRfYRjhL8VCV`: 400 cards, depth 9, R6v1, 50:50, root `feed455a…2d7b986`, tx `nug7cuoVCP18RhaGsG3dNPR5YNBbBLPGWMLjSvQtse2XYGKtRwqhK2qk6tvxL5HhiehTJZRvvHZjMn5Goe4LoFT` |
| Card set 3, Quick | `CHmES9dsJr868ZGnBjKzCndG8E5YXrLfSkePSYKVyqUk`: 1,200 cards, depth 11, R6v1, 50:50, stake 1 tUSDC, root `0c2b7d78…3c73e64e`, tx `2ck3nRmpZpZsUW3qjpm3F8EA96jGkv6ad155gNFPMtwF75jVpMmRu3oCve83Rm2oK3yztsoUnrzaSuCMusCz1g7z` |
| Card set 4, Practice (Daily Challenge only) | `EAARu1aeWGHyFfBdKez2fCjqUVTSwejNZjPxWKyfAJ58`: 100 cards, depth 7, R6v1, 50:50, root `688c92f1…7ce41954`, tx `4Zi9o7QhyVvhyiHWQZ11roZ5r918c3WmURHRMe2gP4RAFo1T9oQvri49KwBhB37bcjHS4vobRJsg2jrJXqthQYCv`. Never served or revealed by the Practice API |

Txs: mint `RSsZNtR8GpA8kjDEj75YbQyMhDj4aPbaFMxd92QzFaq8C4wsjvHzTKRic1NmLyRCMTb1cRc7ny6mTtNfdnBD6Mh`,
init `2vBmvkxdo6dQJ6YAckcaJGyWXMZ8FTpgyQQcHGtShvLYgNgJi628qXtMLNHmTsQLrhD61N8VkjT77eZZQbwuuxEy`,
royale settings `3uVMnefSq1tfhPTwJ7WqM93W9BabP1DXgQhRMnL84ZNtHFWs58ugzUDkRanB6v9QxpCy955PEMAY6AGWDf5QPfX3`.
Update this table in the same PR as any devnet change (upgrade, new set, new parameters).

**Before any devnet work:** check the cluster version and features first (`getVersion`, feature
accounts), and ask the Solana docs MCP (`https://mcp.solana.com/mcp`) on any unclear error
instead of guessing. The first deploy lost time trying SBPFv0 and v2 before finding devnet needs v3.

## Upgrades

**Devnet only accepts SBPFv3 for new deploys and upgrades** (seen 12 Dec 2026: devnet runs Agave
4.5.0 with `disable_sbpf_v0_v1_v2_deployment` active; a v0 or v2 binary fails with "Detected
sbpf_version required by the executable which are not enabled"). `pnpm build:devnet` builds
`target/deploy-sbpfv3/beagly.so` with platform-tools v1.57 `--arch v3`, and the devnet scripts deploy
that file with `scripts/loader-v3.ts` (@solana/kit + `@solana-program/loader-v3`), because
solana-cli 3.0.x cannot parse an SBPFv3 ELF and no Agave 4.x CLI is published for macOS. The
script writes the buffer, deploys or upgrades (extending ProgramData first when the binary grew),
and compares the sha256 of the deployed bytes with the local file. Public devnet RPC rate-limits:
it sends `BEAGLY_PARALLEL` (default 4) writes at a time, and an interrupted run is resumed with
`BEAGLY_BUFFER=<buffer>` (only the chunks that differ are written again). `scripts/program.sh`
(solana-cli) remains for localnet and the e2e upgrade test. LiteSVM 0.10 cannot load SBPFv3, so `cargo test` keeps running the plain `anchor build`
binary; the Surfpool e2e suite passes on both (run it on the v3 binary before every devnet upgrade by
copying it over `target/deploy/beagly.so`). Moving LiteSVM to a release that loads SBPFv3 is open.

The program is deployed with the BPF Upgradeable Loader and **always keeps an upgrade
authority**: nothing here passes `--final`. Everything runs through `scripts/program.sh`, which
does not build (the package.json scripts run `anchor build` first) and reads its settings from
the environment (`BEAGLY_CLUSTER`, `BEAGLY_DEPLOYER`, `BEAGLY_UPGRADE_AUTHORITY`, ...; see the
header of the script). Running the devnet scripts spends SOL: Axel's approval, every time.

- `pnpm deploy:devnet`: `solana program deploy` of `target/deploy/beagly.so` to the address of
  `target/deploy/beagly-keypair.json`, payer and upgrade authority `~/.config/beagly/deployer.json`.
  Refuses if `declare_id!` differs from the keypair's address, if the program already exists, or if
  the binary is the `upgrade-probe` test build.
- `pnpm upgrade:devnet`: checks that the configured key is the upgrade authority, extends
  ProgramData if the new binary is larger, `write-buffer`, `program upgrade`, then prints the old
  and new deploy slot and the sha256 of the deployed bytes (dumped and compared with the local
  file). If it stops after the buffer was written, `solana program close <buffer>` returns the
  buffer's rent.
- **Extending ProgramData differs per cluster** (13 Dec 2026). Devnet refuses
  `ExtendProgramChecked` (invalid instruction data: not active there yet) and accepts the plain
  `ExtendProgram` only with the System Program account passed; solana-test-validator 3.0 refuses the
  plain form ("superseded by ExtendProgramChecked"). `loader-v3.ts` tries the checked form and falls
  back on that refusal (free: it happens in simulation). Two failed upgrade attempts came from
  testing only on a local validator: **before every devnet upgrade, simulate each loader
  instruction against devnet itself** (`simulateTransaction`, `sigVerify: false`), not only locally.
- **ProgramData size: no headroom at first deploy, extend when needed.** `--max-len` defaults to
  the binary size (`BEAGLY_MAX_LEN` overrides). The binary is ~0.8 MB; 2× headroom would lock
  ~5.5 SOL more rent on devnet, where SOL is scarce, while `solana program extend` costs one
  transaction plus the rent of the added bytes, only when a build grows. The loader refuses an
  extension under 10,240 bytes and an extension in the slot the program was deployed in, so the
  script grows by `max(growth, 10 KiB)`. (`solana program deploy` on an existing program would also
  auto-extend; the script uses the explicit buffer + upgrade path so every step is visible.)
- The IDL is not stored onchain by these scripts. If the app ever reads it from chain, publish it
  with `anchor idl init` / `anchor idl upgrade` (Program Metadata) after the upgrade.

**Two authorities, two roles.**

| Role | Held by | Can | Changed with |
| --- | --- | --- | --- |
| Upgrade authority (loader) | deployer key, later a multisig | replace the program code, extend ProgramData, move itself | `solana program set-upgrade-authority` |
| Config authority (`Config.authority`) | the upgrade authority *at `init_config`* | edit the admin list, set the relayer, `update_config`, publish card sets, `set_card_set_stake`, withdraw house profit, `transfer_authority` | `transfer_authority` |

`init_config` requires the upgrade authority as signer so nobody can front-run initialization;
after that the two are independent (`config_authority_is_independent_of_the_upgrade_authority`
in `tests/admin.rs`, and the e2e upgrade test moves the upgrade authority and still runs admin
instructions with the config authority). Moving one never moves the other.

**Moving the upgrade authority to a multisig (manual, not automated).** With a Squads v4
multisig on the same cluster, take its **vault** address (not the multisig account address):

```sh
pnpm upgrade-authority:show                     # current authority = deployer
solana program set-upgrade-authority <PROGRAM_ID> \
  --new-upgrade-authority <SQUADS_VAULT> --skip-new-upgrade-authority-signer-check \
  --upgrade-authority ~/.config/beagly/deployer.json --keypair ~/.config/beagly/deployer.json \
  --url devnet
pnpm upgrade-authority:show                     # authority = vault
```

`--skip-new-upgrade-authority-signer-check` is needed because a vault PDA cannot co-sign; check the
address twice, a typo locks the program for good. Afterwards `upgrade:devnet` refuses to run
(the deployer is no longer the authority). An upgrade then is: `solana program write-buffer
target/deploy/beagly.so`, `solana program set-buffer-authority <BUFFER> --new-buffer-authority
<SQUADS_VAULT>`, and a Squads "program upgrade" proposal for that buffer that the members approve.
Move `Config.authority` to the vault too with `transfer_authority` if the multisig should also hold
the admin list and the house withdrawals (it is one step: check the address).

### Devnet init

`scripts/devnet-init.ts` (`pnpm devnet:init <subcommand>`) sets up the deployed program. Every
subcommand reads onchain state first and sends only what is missing, so a re-run is a no-op and an
interrupted run is resumed by running it again. It sends transaction **v1** (devnet runs Agave 4.5
with `enable_tx_v1` active; Kit 8.6 and the embedded Surfpool support it): compute and loaded-data
limits are measured by simulation (+10%), the signed transaction is simulated again (logs printed on
failure) and only then sent. RPC requests are spaced (`BEAGLY_RPC_INTERVAL_MS`, default 150) and
HTTP 429/5xx retried with backoff; a step that fails transiently re-reads the chain before retrying.
It refuses to send on mainnet. Keys are read by path (`BEAGLY_DEPLOYER`, `BEAGLY_AUTHORITY`,
`BEAGLY_RELAYER`, defaults `~/.config/beagly/*.json`) and never printed. The deployer pays every fee;
the authority key pays the rent of the Royale settings and of each card set.

| Subcommand | Does | Skips when |
| --- | --- | --- |
| `mint` | creates tUSDC (classic SPL Token, 6 decimals, mint authority = authority key) at `createAccountWithSeed(authority, "beagly-tusdc-v1")`; `BEAGLY_TUSDC_MINT` reuses another mint | the mint exists |
| `init` | one tx: `init_config` (signed by the upgrade authority) + `add_admin(authority)` + `transfer_authority(authority)`; then `set_royale_settings` signed by the authority | Config / RoyaleSettings exist (differences are reported, never overwritten) |
| `fund-house <tUSDC>` | **target** balance of the house token account: mints the shortfall to the authority (minus what it already holds) and `fund_house`s it, in one tx | the house already holds ≥ the target |
| `publish-set <id> [--stake <tUSDC>]` | reads the set from Postgres (`DATABASE_URL`, schema `BEAGLY_DB_SCHEMA`, default `dataset`) in a read-only transaction, recomputes every leaf hash, the root and every stored proof, then `publish_card_set`. Refuses a set whose rule is not R6v1 unless `--any-rule` (a root is permanent for its set id) | the CardSet exists with the same root, size, depth, kind, p_rug and rule (different values = error) |
| `set-mint-authority <address>` | SPL `SetAuthority(MintTokens)` on tUSDC to `<address>`, signed by whichever key holds it now: the authority key (first hand-over to the faucet key, #57) or `BEAGLY_MINTER` (default `~/.config/beagly/faucet.json` when present; rotating the faucet key, e.g. to a key generated on the backend server). Config is untouched. Afterwards `fund-house` mints with `BEAGLY_MINTER` | the mint authority already is `<address>` (a current authority held by neither key is refused) |
| `set-relayer <address>` | `set_relayer` signed by the Config authority: Config.relayer = `<address>` (the backend server's own relayer key; its private key never leaves the server). Only private rooms check it onchain | Config.relayer already is `<address>` |
| `add-admin <address>` | `add_admin` signed by the Config authority (max 8 admins). Give it a key that does nothing else: admins can pause, fund the house, change Royale settings and schedule rooms | `<address>` already in the admin list |
| `status` | JSON: upgrade authority, key balances, mint, Config, Royale settings, house balance and counters, every CardSet (getProgramAccounts) with its recorded tx | |

Defaults (all changeable later with `update_config`, `set_royale_settings`, `set_card_set_stake`):
Quick `h` 300 bps, max liability 100 bps, daily limit 500 tUSDC (game-modes.md §1), reveal timeout
300 s and deal TTL 7,200 s (operational, as the e2e harness; the docs set no value). Royale: pick 15 s,
10 rounds, 2–16 players (max 16), fee 200 bps (§2); reveal 15 s, entries 1/5/10 tUSDC, start lead
0–24 h, stuck timeout 300 s (operational). Card sets: `p_rug_bps = floor(n_rug × 10000 / leaf_count)`,
`rule_version` onchain = `card_sets.rule_code` (the meta-hash code, R6v1 = 2), Quick stake 1 tUSDC
(§1, `--stake` overrides), Practice/Royale stake 0 (the program requires it).

**The database is only read.** While the data collection writes to `dataset`, the publish signature is
recorded only in `contract/.devnet-state.json` (gitignored, keyed by genesis hash: addresses and
signatures, no keys); the script prints the `UPDATE dataset.card_sets SET published_tx = ...` to run
once the collection is done. Order on a fresh cluster: `mint`, `init`, `fund-house <n>`,
`publish-set <id>` per set, `status`. Tested in `tests-e2e/devnet-init.e2e.test.ts` (sets built by the
backend's `createCardSet` in a throwaway schema `devnet_init_e2e`).

### Devnet smoke

`scripts/devnet-smoke.ts` (`pnpm devnet:smoke quick|royale|all [--dry-run]`) plays one Quick game and
one Battle Royale room on the deployed program with fresh throwaway players (generated in memory,
no SOL) and the published card sets; the leaves and proofs are read from Postgres (`DATABASE_URL`,
`BEAGLY_DB_SCHEMA` default `dataset`, read-only connection) and checked against the onchain root
before anything is sent. Same sending rules as devnet-init (v1, limits by simulation, signed
simulation before send with the logs on failure, RPC spacing + 429 retry, refuses mainnet, keys by
path: `BEAGLY_RELAYER`, `BEAGLY_AUTHORITY`, `BEAGLY_FAUCET`). The relayer pays every fee and the rent
of player accounts, deals and token accounts; the faucet key signs the tUSDC mints; the authority
schedules the room. Every account the run opens is closed at its end (deal, room, player accounts,
token accounts after burning the test tUSDC), so a completed run costs only the fees.

- **Quick** (set `BEAGLY_QUICK_SET`, default 3): mint, deposit + session key, `quick_request_deal(3)`,
  draw after the seed slot, `quick_predict` + `quick_settle` signed by the session key for card 0
  (right) and card 1 (wrong), card 2 skipped, `close_quick_deal`, withdraw + `close_player_account`.
  Checks: payout = `quickPayout`, balances, `used` bits of the drawn cards, skipped card untouched.
- **Royale** (set `BEAGLY_ROYALE_SET`, default 2; `BEAGLY_ROYALE_PLAYERS` default 3, smallest allowed
  entry, start `BEAGLY_ROYALE_LEAD_SECS` default 30 s after scheduling): player 0 is always right and
  one other player drops per round, so the room ends after N-1 rounds. Every pick is committed and
  revealed early, so no window has to run out. Checks the pot against game-modes.md §2 (share, fee to
  house, balances after claims), then `close_room` and cash-out.

Since the tUSDC mint authority moved to the server's faucet key (`7aNx…`, #57), this machine can no
longer mint, so `devnet:smoke` stops at its preflight here ("mint authority is 7aNx…, not the faucet
key"). Until the script funds its players through the public faucet API, test a devnet upgrade with
simulations (see Upgrades) and a Quick game through the live API (faucet, deposit + session, deal +
draw, predict).

`--dry-run` runs the preflight (mint authority = faucet key, admin, set kind and root, house cap,
funds) and prints the cost estimate without sending. Progress goes to stderr, the JSON summary
(signatures, CU, accounts, balances, checks) to stdout, also on failure (`error` set) so a half-done
run can be cleaned up. Values other activity can move (house vault, authority SOL) are reported but
do not fail the run. Tested in `tests-e2e/devnet-smoke.e2e.test.ts` (the Waiter is injected: Surfpool
time travel there, real polling of the Clock sysvar on devnet).

### Settle sweeper

**Why.** `quick_request_deal`, `quick_draw` and `quick_predict` can be sent from a player's own wallet,
without the relayer, and `quick_claim_timeout` pays a prediction as right once
`quick_reveal_timeout_secs` (300 s on devnet) pass without a reveal. The backend only settles the
predictions that come through its API, so a self-played wrong prediction would be paid as right.
`quick_settle` is permissionless: `scripts/devnet-settle-sweeper.ts` (`pnpm devnet:sweep`) settles
every predicted, unsettled card long before the timeout.

Every `--interval` seconds (default 20): `getProgramAccounts` for QuickDeal accounts (memcmp on the
discriminator), cards with the predicted bit set and the settled bit clear, leaf + proof from
`card_set_leaves` (`DATABASE_URL`, default the local Postgres, `BEAGLY_DB_SCHEMA` default `dataset`,
read-only connection), leaf hash and root recomputed and compared with the onchain CardSet root, then
one `quick_settle` per card. A proof that does not reach the root is never sent (an `error` line). A
card someone else settled first (AlreadySettled, in simulation or onchain) is a `skip` line, so it
can run next to the backend relayer. Fee payer: `BEAGLY_SWEEPER`, else `BEAGLY_DEPLOYER` (default
`~/.config/beagly/deployer.json`), 5,000 lamports per settle. Same sending rules as devnet-init. Stdout
is one JSON line per `settle` (deal, card, set, leaf, outcome, side, signature), `skip`, `error`, and a
`heartbeat` per pass with the counts. `--dry-run` reads and verifies one pass and sends nothing;
`--once` sends one pass and exits non-zero on errors.

```sh
pnpm devnet:sweep --dry-run                     # what would be settled now
nohup node scripts/devnet-settle-sweeper.ts --interval 20 > sweeper.log 2>&1 &
```

This is a stopgap run from a developer machine. **The backend must run the same sweep permanently**
(server-side, with the relayer key and the server's database) for as long as `quick_claim_timeout`
exists in this form. First run on devnet (13 Dec 2026): 1 predicted card left unsettled for 47 min,
settled as a loss by `49Zi7arx4PmnTUAvQRyc9vukkkf2MFQWaujdzgzSytyFaNxF78dgLwx9bA8hWMHM3iAfUnPBAS9brGkPTLouoxQn`.
Tested in `tests-e2e/devnet-settle-sweeper.e2e.test.ts` (self-played Quick with no relayer, settle,
claim after the timeout refused, race with a second settler, forged proof refused, 15-card pass).

### Account layout and upgrade rules

Every account has `version: u8` as its **first field** (byte 8, right after the discriminator),
set at creation. Long-lived accounts end their fixed part with `_reserved: [u8; N]`, zero at
creation (Codama exposes it as `reserved`). Sizes include the 8-byte discriminator; rent at the
current 6,960 lamports per byte, account overhead (128 bytes) included:

| Account | Lives | Version | Reserved | Size | Rent | Why this much reserved |
| --- | --- | --- | --- | --- | --- | --- |
| `Config` | forever (1) | 1 | 128 | 586 B | 0.00497 SOL | most settings live here; rent paid once |
| `HouseVault` | forever (1) | 1 | 128 | 218 B | 0.00241 SOL | 16 more u64 counters (per-mode stats) |
| `RoyaleSettings` | forever (1) | 1 | 128 | 214 B | 0.00238 SOL | room rules are the likeliest to gain options |
| `PlayerAccount` | per player | 1 | 64 | 234 B | 0.00252 SOL | one per player and the relayer pays: 2 keys or 8 u64 (+0.00045 SOL each) |
| `CardSet` | per set | 1 | 64, before `used` | 184 B + bitmap (≤ 2,048) | 0.00217 SOL + bitmap | a second root or a rule hash |
| `QuickDeal` | minutes–hours, closed | 1 | none | 255 B | 0.00267 SOL | closed after use |
| `Room` | one game, closed | 1 | none | 1,264 B | 0.00969 SOL | closed after the claims |

`CardSet` puts `_reserved` before the `used` bitmap, its only variable-size field, so every fixed
field and the bitmap's length prefix keep fixed offsets (`tests/card_set.rs` checks this).

Rules for every future program version (the e2e upgrade test is the template for checking them):

1. **Never reorder, retype or remove a field, and never change a discriminator** (do not rename an
   account struct: Anchor derives the discriminator from the name). Accounts written by an older
   version must still deserialize.
2. **Add fields by consuming `_reserved`**: declare the new field just before `_reserved` and shrink
   the array by its size, so the total size is unchanged. Zero must be a valid value of the new field
   (old accounts hold zeros there), or the code must treat `version < N` as "not set yet".
3. **Bump `VERSION`** of that account when its layout changes, and set the new version wherever the
   account is created. Code that reads the new field checks `version` where zero would be wrong.
4. **Growing beyond `_reserved`**: add an admin- or owner-signed instruction with Anchor
   `realloc = 8 + NEW_SPACE, realloc::payer = ..., realloc::zero = true` that also bumps `version`;
   instructions that need the new fields require the new version. One instruction may grow an
   account by at most 10,240 bytes. For `CardSet`, growth must move the `used` bitmap, so prefer
   the reserved bytes there.
5. Short-lived accounts (`QuickDeal`, `Room`) have no reserved space: a new layout gets a new
   `VERSION`, and the program keeps reading the old one until every old account is closed (or
   pause the mode, let them drain, then upgrade).
6. No `migrate_*` instruction exists yet because nothing needs one; add it only together with a
   layout change that cannot be done with rules 2–4.
7. Before any upgrade: `pnpm contract:test` and `pnpm contract:e2e` (which upgrades a live surfnet
   from the current build to a second build), the `solana-dev` security checklist, then
   `pnpm upgrade:devnet` with approval. Record the printed slot and sha256 in the PR.

## Tests and measured compute

- LiteSVM (`programs/beagly/tests/`): one file per area, shared harness in `tests/common/mod.rs`
  (synthetic SlotHashes, Merkle `TestSet`, event decoding). 100 tests at the last run.
- End-to-end (`tests-e2e/`): `@solana/surfpool` 1.10 embedded (offline), the program from
  `target/deploy/beagly.so`, real transactions through `@beagly/client` + `@solana/kit`. The harness
  rewrites the ProgramData upgrade authority to a test key (Surfpool deploys with a placeholder),
  creates a test USDC mint and moves time/slots with Surfpool time travel.
  Surfpool's SlotHashes only holds the slots it produced, so draws use the first slot `>= seed_slot`.
  `upgrade.e2e.test.ts` upgrades the program in place with `scripts/program.sh` (real loader
  buffer / extend / upgrade transactions through the Solana CLI, which must be on PATH) to
  `target/deploy/beagly-upgrade-probe.so`, a build with the test-only `upgrade-probe` feature
  (`withdraw` logs `beagly:upgrade-probe`); `test:e2e` builds it before the normal build. Its
  deploy test is skipped when `target/deploy/beagly-keypair.json` is not the key of the declared
  program id on that machine. 14 tests at the last run (~1 min, most of it the two buffer writes),
  plus 16 in `devnet-init.e2e.test.ts` 8 in `devnet-smoke.e2e.test.ts` and 4 in `devnet-settle-sweeper.e2e.test.ts`, which need the local Postgres (`DATABASE_URL`, default
  `postgres://beagly:beagly@localhost:54329/beagly`) for their throwaway schemas.

Compute units measured on 12 Dec 2026, after the version / reserved fields (LiteSVM / surfnet):

| Instruction(s) | CU | Tx size |
| --- | --- | --- |
| `reveal_card`, depth 14 | 9,150 / 9,150 | |
| `deposit` + `set_session` | not measured / 25,377 | 577 B |
| `quick_predict` + `quick_settle`, depth 7 | 49,116 / 43,054 | 887 B |
| `quick_predict` + `quick_settle`, depth 14 | 50,627 / 44,595 | 1,111 B (limit 1,232) |
| `royale_settle_round`, continuing | 23,639 / 23,856 | |
| `royale_settle_round`, finishing (payout split) | 31,911 / 26,059 | |
| `royale_settle_round`, 16 players, depth 14 | 25,363 / not measured | |
