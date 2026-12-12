# Desain sisi Solana: Rug or Run (devnet)

> Status: riset + desain, 12 Des 2026. Penulis: Claude (untuk Axel). Belum ada kode di repo.
> Semua versi dan alamat di dokumen ini **dilihat langsung di sesi ini** (output CLI, npm registry,
> RPC devnet, halaman Circle). Yang belum terbukti ditandai **belum terbukti**.
>
> Prototipe program yang benar-benar dikompilasi ada di scratchpad (sekali pakai, bisa hilang):
> `/private/tmp/claude-501/s/820460644228/scratchpad/solana/beagly-prog/`. Potongan Rust di bawah
> diambil dari prototipe itu, bukan ditulis dari ingatan.

---

## 0. Ringkasan keputusan

| Topik | Keputusan |
| --- | --- |
| Framework | Anchor 1.x. Crate `anchor-lang`/`anchor-spl` **1.2.2**, dan naikkan CLI ke 1.2.2 juga (lihat 1.2: CLI 1.0.2 + crate 1.0.2 tidak bisa di-pin). |
| Mode | **Practice** (tanpa wallet, tebakan offchain, tapi jawaban terkunci dan bisa diverifikasi onchain), **Ranked** (wallet, tebakan ditandatangani onchain, stake 0, untuk Daily Challenge/leaderboard), **Arena** (wallet, stake tUSDC, parimutuel per kartu, tebakan tersegel). Satu program, satu alur. |
| Komitmen jawaban | Bukan `hash(hasil+salt)` per ronde, tapi **Merkle root dari seluruh daftar kandidat** (tiap leaf = token + snapshot + outcome + salt), dipublikasikan onchain **sebelum** token dipilih. |
| Pemilihan token | Acak dari **SlotHashes** pada `seed_slot` yang ditetapkan saat ronde dibuat, dihitung **di dalam program** (`public_draw_round`). Operator tidak bisa memilih token, tidak bisa mengubah outcome. |
| Reveal | `public_reveal_cards`: preimage leaf + Merkle proof, diverifikasi program. Hanya setelah `close_ts`. Tidak ada outcome terbaca onchain sebelum itu. |
| Tebakan | Satu transaksi untuk semua kartu (bitmask `u16`). Ranked: plain. Arena: sealed (`sha256` komitmen) lalu di-reveal permissionless setelah close. |
| Payout | Parimutuel **per kartu**, fee hanya dari sisi kalah. Tidak ada yang benar = refund, semua benar = stake kembali, satu pemain = stake kembali. Tidak di-reveal sampai `settle_deadline` = siapa pun bisa `cancel`, semua refund. |
| Token Arena | Mint uji milik kita (**tUSDC**, 6 desimal) dengan faucet sekali klik. Program tidak terikat mint, jadi Circle devnet USDC (`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`, terverifikasi) tetap bisa dipakai per ronde. |
| Biaya transaksi pemain | Disponsori backend (fee payer + rent payer). Juri cukup punya wallet, tidak perlu SOL devnet. |
| Hash | `sha256` (syscall onchain, `@noble/hashes` di TS). Golden vector Rust dan TS **sudah dicocokkan** (6/6 sama). |
| Client | IDL Anchor -> Codama -> `@beagly/client` (Kit-native), dipakai backend dan frontend. Sudah dicoba: generate sukses dari IDL prototipe. |
| Frontend wallet | `@solana/kit-plugin-wallet` + `@solana/react` (Wallet Standard). Bukan `@solana/wallet-adapter-*`. |
| Testing | Rust + LiteSVM untuk unit/instruksi (template default `anchor init`), Surfpool embedded (`@solana/surfpool`) + Codama client untuk integrasi end-to-end backend. |
| Blinks | Layak sebagai P2 untuk Daily Challenge, ditulis langsung mengikuti spec Actions (bukan SDK `@solana/actions` yang masih bergantung web3.js v1). Unfurl di X **belum terbukti**. |

---

## 1. Versi dan toolchain yang terverifikasi

### 1.1 Terpasang di mesin Axel (output CLI, 12 Des 2026)

| Alat | Versi | Catatan |
| --- | --- | --- |
| `anchor-cli` | 1.0.2 (via avm, `avm list` menunjukkan 1.2.2 dan 2.0.0-rc.4 tersedia) | |
| `avm` | 0.31.1 | |
| `solana-cli` | 3.0.13 (Agave client) | Matriks kompatibilitas skill: Anchor 1.0.x berpasangan dengan Solana CLI 3.x. Anchor 1.2.x di-CI dengan 4.1.2. |
| `surfpool` | 1.0.0 di `~/.local/bin/surfpool` | **Lama.** Tidak punya subcommand `update`. Matriks: transaksi v1 butuh Surfpool >= 1.5; `anchor test` 1.2 di-CI dengan 1.5.0. |
| `rustc` / `cargo` | 1.93.0 | `rust-toolchain.toml` hasil `anchor init` mem-pin **1.89.0** (sudah terpasang). |
| Node / pnpm | v24.22.1 / 12.3.4 | |
| Devnet RPC `getVersion` | `solana-core 4.5.0` | Di atas minimum transaksi v1 (Agave 4.2.0). |

### 1.2 Temuan penting saat `anchor init` + `anchor build` (dicoba di scratchpad)

1. **`anchor-lang = "1.0.2"` di Cargo.toml hasil init adalah caret requirement**, dan Cargo me-resolve ke
   **`anchor-lang 1.2.2`** (dicek di `Cargo.lock`). CLI 1.0.2 tidak memberi peringatan dalam kasus ini,
   jadi mismatch-nya diam-diam.
2. **Mem-pin `anchor-lang = "=1.0.2"` gagal build.** `anchor-lang 1.0.2` memakai caret ke sub-crate-nya, jadi
   `anchor-syn`, `anchor-derive-accounts` dan lainnya tetap ter-resolve ke 1.2.2, dan kompilasi gagal dengan
   `cannot find ... CreateAccountAllowPrefund in module anchor_lang::system_program` (8 error). Ini sesuai
   catatan skill bahwa pin antar-crate baru diketatkan di 1.1.2.
3. Dengan `anchor-lang = "1.2.2"` eksplisit, build sukses, tapi CLI 1.0.2 mencetak:
   `WARNING: anchor-lang version(1.2.2) and the current CLI version(1.0.2) don't match ... add [toolchain] anchor_version = "1.2.2"`.
4. `anchor-spl` 1.2.2 dengan `default-features = false` gagal: `enable exactly one of the solana-v3 or solana-v4 features`.
   Pakai default features (`anchor-spl = "1.2.2"`), itu sudah termasuk `token`, `token_2022`, `associated_token`, `solana-v3`.
5. `anchor_lang::solana_program` di 1.2.2 **tidak** me-re-export modul hash. Tambahkan
   `solana-sha256-hasher = { version = "3", features = ["sha2"] }` (fitur `sha2` wajib agar `cargo test` di host bisa hash;
   di target SBF otomatis memakai syscall).
6. Build pertama ~2 menit. `.so` prototipe lengkap (10 instruksi, anchor-spl) = 469.648 byte.
   `solana rent 469693` ke devnet = **1,209789075 SOL**. Siapkan >= 3 SOL devnet di wallet deployer
   (buffer deploy menahan SOL sementara).

**Rekomendasi toolchain:** `avm install 1.2.2 && avm use 1.2.2`, tulis `anchor_version = "1.2.2"` di
`[toolchain]` Anchor.toml, crate `anchor-lang = "1.2.2"` dan `anchor-spl = "1.2.2"`, commit `Cargo.lock`.
Solana CLI 3.0.13 terbukti cukup untuk `anchor build` dengan crate 1.2.2. Saya tidak menjalankan
`avm use 1.2.2` (mengubah global env Axel). Setelah upgrade, jalankan ulang `anchor build` untuk memastikan.
Untuk Surfpool CLI: pasang ulang lewat `curl -sL https://run.surfpool.run/ | bash` (cara install resmi di skill;
jangan `cargo install surfpool`, nama crate itu diserobot). Test integrasi TS tidak butuh CLI karena pakai
`@solana/surfpool` embedded.

### 1.3 Versi npm (npm registry, 12 Des 2026)

| Paket | Versi | Paket | Versi |
| --- | --- | --- | --- |
| `@solana/kit` | 8.6.0 | `@solana/react` | 8.6.0 |
| `@solana/kit-plugin-rpc` | 0.23.0 | `@solana/kit-plugin-wallet` | 0.23.0 (peer: `react ^19.3.1`, `@solana/kit ^8.6.0`, `@solana/react ^8.6.0`) |
| `@solana/kit-plugin-signer` | 0.23.0 | `@solana/kit-plugin-litesvm` | 0.23.0 |
| `@solana/surfpool` | 1.10.0 | `litesvm` (npm) | 1.6.4 |
| `codama` | 1.11.1 | `@codama/nodes-from-anchor` | 1.5.7 |
| `@codama/renderers-js` | 2.9.1 | `@codama/cli` | 1.6.4 |
| `@solana-program/token` | 0.18.0 | `@solana-program/system` | 0.16.0 |
| `@anchor-lang/core` | 1.2.2 | `@noble/hashes` | 2.5.0 |
| `@solana/actions` | 1.6.6 (terakhir diubah 2025-06-02, dependensi `@solana/web3.js ^1.61.0`) | `turbo` | 2.11.14 |

Export Kit yang dipakai di desain ini sudah dicek ada di `@solana/kit` 8.6.0: `createNoopSigner`,
`partiallySignTransactionMessageWithSigners`, `createKeyPairSignerFromBytes`,
`getBase64EncodedWireTransaction`, `getTransactionDecoder`, `compileTransaction`, `createClient`.
`@solana/kit-plugin-wallet` mengekspor `walletSigner`, `walletIdentity`, `walletPayer`, `walletWithoutSigner`.

---

## 2. Model game di sisi chain

Tiga jenis ronde memakai program yang sama:

| | Practice | Ranked (Daily Challenge, leaderboard) | Arena |
| --- | --- | --- | --- |
| Wallet | Tidak perlu | Perlu | Perlu |
| Tebakan onchain | Tidak (disimpan di DB backend) | Ya, plain bitmask, ditandatangani wallet | Ya, **sealed** (hash), di-reveal setelah close |
| Stake | 0 | 0 | `stake_per_card` tUSDC per kartu |
| Komitmen jawaban + draw + reveal onchain | Ya | Ya | Ya |
| Kapan pemain melihat jawaban | Langsung setelah swipe (offchain, tapi bisa diverifikasi terhadap root onchain) | Langsung setelah tebakannya terkonfirmasi onchain | Hanya setelah ronde close |
| Candidate set | `Practice` (boleh dipakai ulang) | `Arena` (tidak dipakai ulang) | `Arena` (tidak dipakai ulang) |

Kenapa dua candidate set: kartu Practice dibuka seketika ke siapa pun, jadi identitas dan jawabannya bisa
tersebar. Kartu Arena/Ranked tidak boleh pernah muncul di Practice, dan tidak boleh dipakai ulang antar ronde
Arena (bitmap `used` onchain menjaganya).

Alur satu ronde:

```
backend                         program                               pemain
-------                         -------                               ------
publish_candidates(root) ---->  CandidateSet{root}  (sekali per musim)
create_round(args)       ---->  Round{AwaitingDraw, seed_slot=now+2}
(tunggu >= 2 slot)
public_draw_round        ---->  baca SlotHashes[seed_slot] -> seed
                                pilih leaf index per kartu -> Round{Open}
serve kartu (snapshot T0+24j, tanpa identitas)  ------------------>  swipe 5 kartu
                                player_submit_picks(mask | hash) <--  1 tanda tangan
(close_ts lewat)
public_reveal_picks (Arena)  -> cek sha256(picks) == hash
public_reveal_cards(proofs)  -> cek Merkle proof terhadap root -> Settled
public_claim (crank, per entry) -> transfer payout, tutup entry
authority_sweep_round        -> fee + dust ke treasury, tutup vault
```

---

## 3. Desain program (Anchor 1.x)

### 3.1 Akun

Ukuran di bawah **termasuk** 8 byte discriminator dan diambil dari `get*Size()` client Codama yang
digenerate dari IDL prototipe. Rent dari `solana rent <bytes>` ke devnet.

| Akun | Seeds | Ukuran | Rent devnet | Isi |
| --- | --- | --- | --- | --- |
| `GlobalConfig` | `["config"]` | 172 B | 0,0007725 SOL | admin, round_authority, treasury, fee_bps, status (kill switch), reserved |
| `CandidateSet` | `["candidates", set_id u32 LE]` | 640 B | 0,0019776 SOL | merkle_root, leaf_count, depth, kind, bitmap 4096 bit |
| `Round` | `["round", round_id u64 LE]` | 393 B | 0,001341575 SOL | parameter, seed, card_indices, outcomes, counts, akuntansi |
| `PlayerEntry` | `["entry", round, player]` | 172 B | 0,0007725 SOL | picks, stake, rent_payer |
| Vault (token account) | `["vault", round]`, authority = PDA `Round` | 165 B | 0,000754475 SOL | tUSDC pool ronde |
| Mint authority tUSDC | `["mint-auth"]` (PDA tanpa data) | 0 | 0 | authority faucet |

Tambahan di desain final yang belum ada di prototipe: `GlobalConfig.faucet_mint: Pubkey` dan
`GlobalConfig.sponsor: Pubkey` (diambil dari `_reserved`, jadi ukuran tetap).

Struct (dari prototipe yang sudah dikompilasi, dipersingkat):

```rust
pub const MAX_CARDS: usize = 10;          // bitmask u16, 5 kartu dipakai default
pub const MAX_LEAVES: u32 = 4096;         // bitmap 512 byte
pub const MAX_DEPTH: u8 = 12;             // proof 12 x 32 byte
pub const MAX_FEE_BPS: u16 = 1_000;       // 10% maksimum
pub const SEED_SLOT_DELAY: u64 = 2;

#[account] #[derive(InitSpace)]
pub struct GlobalConfig {
    pub admin: Pubkey, pub round_authority: Pubkey, pub treasury: Pubkey,
    pub fee_bps: u16, pub status: ProgramStatus /* Active | Paused */, pub bump: u8,
    pub _reserved: [u8; 64],
}

#[account] #[derive(InitSpace)]
pub struct CandidateSet {
    pub set_id: u32, pub kind: SetKind /* Practice | Arena */,
    pub merkle_root: [u8; 32], pub leaf_count: u32, pub depth: u8, pub allow_reuse: bool,
    pub published_at: i64,
    pub retired_list_hash: [u8; 32],   // sha256 daftar lengkap, dipublikasikan saat set dipensiunkan
    pub used_count: u32, pub bump: u8, pub _reserved: [u8; 32],
    pub used_bitmap: [u8; 512],        // field besar di akhir (offset memcmp stabil)
}

#[account] #[derive(InitSpace)]
pub struct Round {
    pub round_id: u64, pub candidate_set: Pubkey, pub mint: Pubkey, pub vault: Pubkey,
    pub kind: RoundKind /* Practice | Ranked | Arena */,
    pub status: RoundStatus /* AwaitingDraw | Open | Settled | Cancelled */,
    pub card_count: u8, pub sealed_picks: bool, pub fee_bps: u16 /* snapshot dari config */,
    pub stake_per_card: u64,
    pub open_ts: i64, pub close_ts: i64, pub pick_reveal_deadline: i64, pub settle_deadline: i64,
    pub seed_slot: u64, pub drawn_slot: u64, pub seed: [u8; 32],
    pub card_indices: [u32; MAX_CARDS],
    pub revealed_mask: u16, pub outcomes_mask: u16 /* bit i = 1 => kartu i RUN */,
    pub run_counts: [u32; MAX_CARDS],
    pub entry_count: u32, pub revealed_entry_count: u32, pub claimed_count: u32,
    pub total_staked: u64, pub fee_amount: u64, pub total_paid: u64, pub fee_withdrawn: bool,
    pub bump: u8, pub vault_bump: u8, pub _reserved: [u8; 64],
}

#[account] #[derive(InitSpace)]
pub struct PlayerEntry {
    pub round: Pubkey, pub player: Pubkey,
    pub rent_payer: Pubkey,            // sponsor backend; menerima rent kembali saat claim
    pub picks_hash: [u8; 32],          // Arena (sealed)
    pub picks_mask: u16,               // bit i = 1 => pemain pilih RUN untuk kartu i
    pub revealed: bool, pub stake_total: u64, pub submitted_at: i64, pub bump: u8,
    pub _reserved: [u8; 16],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub enum PickInput { Plain { mask: u16 }, Sealed { hash: [u8; 32] } }

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CardReveal {
    pub card_index: u8, pub outcome: u8 /* 0 RUG, 1 RUN */,
    pub meta_hash: [u8; 32], pub salt: [u8; 32], pub proof: Vec<[u8; 32]>,
}
```

Catatan: akun Anchor tidak pakai `#[repr]`/zero-copy; semua di bawah 10 KB. `Round` dan `CandidateSet`
di-`Box` di struct `Accounts` untuk menjaga stack 4 KB.

### 3.2 Skema hash (byte persis)

Semua integer **little-endian**. Semua `Pubkey` = 32 byte mentah (bukan base58). String domain = ASCII tanpa
terminator. `||` = konkatenasi.

```
snapshot_sha256 = sha256(byte persis file snapshot JSON yang disajikan backend)   // backend menyimpan byte-nya, bukan objek
meta  = sha256("beagly:meta:v1"  || token_mint[32] || pool_address[32] || snapshot_sha256[32] || rule_version:u16)
leaf  = sha256(0x00 || "beagly:leaf:v1" || set_id:u32 || leaf_index:u32 || outcome:u8 || meta[32] || salt[32])
node  = sha256(0x01 || left[32] || right[32])
        // proof berurutan dari bawah; level k: jika bit k dari leaf_index = 0, node(cur, sib), selain itu node(sib, cur)
        // slot kosong (index >= leaf_count) diisi [0u8; 32]
picks = sha256("beagly:picks:v1" || round_id:u64 || player[32] || mask:u16 || salt[32])
seed  = sha256("beagly:draw:v1"  || round_id:u64 || seed_slot:u64 || slot_hash[32] || merkle_root[32])
r_i   = u64 LE dari sha256(seed || i:u8)[0..8]
```

- `outcome`: 0 = RUG, 1 = RUN.
- Prefix `0x00`/`0x01` memisahkan leaf dari node (mencegah second-preimage).
- `salt` leaf = 32 byte acak. Saran: `salt = HMAC-SHA256(SALT_MASTER_KEY, set_id:u32 || leaf_index:u32)`,
  jadi salt bisa dihitung ulang kalau DB hilang. `SALT_MASTER_KEY` hanya ada di secret backend.
- `rule_version` mengikat aturan RUG/RUN versi berapa yang menghasilkan outcome (aturan ada di README).
- `picks` memasukkan `player`, jadi menyalin hash tebakan orang lain tidak berguna (reveal-nya pasti gagal).

Implementasi TS (dijalankan di sesi ini, `@noble/hashes` 2.5.0 + `@solana/kit` 8.6.0). Calon isi
`packages/shared/src/hash.ts`:

```ts
import { sha256 } from '@noble/hashes/sha2.js';
import { getAddressEncoder, type Address } from '@solana/kit';

const te = new TextEncoder();
const u8 = (n: number) => Uint8Array.of(n & 0xff);
const u16le = (n: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; };
const u32le = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
const u64le = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, n, true); return b; };
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
};
const H = (...parts: Uint8Array[]) => sha256(cat(...parts));
export const addrBytes = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

export const cardMetaHash = (mint: Uint8Array, pool: Uint8Array, snapshotSha256: Uint8Array, ruleVersion: number) =>
  H(te.encode('beagly:meta:v1'), mint, pool, snapshotSha256, u16le(ruleVersion));
export const leafHash = (setId: number, leafIndex: number, outcome: 0 | 1, meta: Uint8Array, salt: Uint8Array) =>
  H(u8(0), te.encode('beagly:leaf:v1'), u32le(setId), u32le(leafIndex), u8(outcome), meta, salt);
export const nodeHash = (l: Uint8Array, r: Uint8Array) => H(u8(1), l, r);
export const rootFromProof = (leaf: Uint8Array, idx: number, proof: Uint8Array[]) =>
  proof.reduce((cur, sib, k) => (((idx >>> k) & 1) === 0 ? nodeHash(cur, sib) : nodeHash(sib, cur)), leaf);
export const picksHash = (roundId: bigint, player: Uint8Array, mask: number, salt: Uint8Array) =>
  H(te.encode('beagly:picks:v1'), u64le(roundId), player, u16le(mask), salt);
export const drawSeed = (roundId: bigint, seedSlot: bigint, slotHash: Uint8Array, root: Uint8Array) =>
  H(te.encode('beagly:draw:v1'), u64le(roundId), u64le(seedSlot), slotHash, root);
export const drawRand = (seed: Uint8Array, i: number) => new DataView(H(seed, u8(i)).buffer).getBigUint64(0, true);
```

Pembangun pohon (backend) mengikuti aturan yang sama: pad ke `2^depth` dengan `[0;32]`, naik level dengan
`nodeHash(kiri, kanan)` berdasarkan posisi index.

**Golden vectors** (input: `mint=[1;32]`, `pool=[2;32]`, `snapshot=[3;32]`, `salt=[4;32]`, `rule_version=1`,
`set_id=7`, `leaf_index=5`, `outcome=1`, `round_id=42`, `player=[9;32]`, `mask=0b10110`, `seed_slot=1000`,
`slot_hash=[5;32]`, `root=[6;32]`, proof `[[7;32],[8;32]]`). Rust (`cargo test`) dan TS (`node hash.mts`)
mencetak nilai yang **identik**:

```
meta  6e4b03bc0a4abd7e9e751fa33ddb292d87db7f826729fca7ec470887fa95ccff
leaf  a158549a8fe32d78cb972daee5bf26b44b2f77fdf6c65aa0ae416b5e09fe4bf8
picks ce19e24b2f40fda3c420834cf8190076c9558790db3a8095240352e91998d547
seed  96bd8f7538515458136a3ab760c760bf32b848b0cab910cb55821fc5b1d14c06
rand0 4660921518984852641
root  ced6e23455b3aeba43252072fa65c4a7542fc03257f8e0d38dbfcfbe2f2893fc
```

Vector ini harus jadi tes di dua sisi (Rust `hashing.rs` dan `packages/shared`), supaya perubahan byte layout
langsung ketahuan.

### 3.3 Instruksi

Penamaan `subject_verb_object` sesuai skill (`authority_*` = backend, `player_*` = pemain, `public_*` = siapa
pun/crank). Semua instruksi di tabel ini (kecuali yang ditandai) **sudah dikompilasi** di prototipe dan
muncul di IDL.

| Instruksi | Signer | Argumen | Inti cek |
| --- | --- | --- | --- |
| `init_config` | admin | `round_authority, treasury, fee_bps` | `fee_bps <= 1000`; **admin harus upgrade authority program** (cek `ProgramData`), jadi init tidak bisa di-front-run |
| `admin_update_config` (belum di prototipe) | admin | authority baru, treasury, fee, status, faucet_mint, sponsor | status `Paused` menghentikan `create_round`/`publish_candidates` |
| `authority_publish_candidates` | round_authority | `set_id, kind, merkle_root, leaf_count, depth` | `leaf_count <= 4096`, `depth <= 12`, `2^depth >= leaf_count`; Practice set otomatis `allow_reuse` |
| `authority_create_round` | round_authority | `CreateRoundArgs{round_id, kind, card_count, sealed_picks, stake_per_card, open_ts, close_ts, pick_reveal_secs, settle_secs}` | kind cocok dengan jenis set dan stake (Practice: set Practice, stake 0, plain; Ranked: set Arena, stake 0; Arena: set Arena, stake > 0); `seed_slot = slot + 2`; init vault PDA |
| `public_draw_round` | siapa pun | - | `status == AwaitingDraw`, `slot > seed_slot`, ambil hash slot pertama yang diproduksi `>= seed_slot` dari SlotHashes, hitung index, tandai bitmap, `-> Open` |
| `player_submit_picks` | player + rent_payer | `PickInput` | bukan Practice; `Open` dan `open_ts <= now < close_ts`; plain: `mask >> card_count == 0`; sealed harus cocok dengan `round.sealed_picks`; stake `> 0` -> `transfer_checked` ke vault; `init` entry (tidak bisa kirim dua kali) |
| `public_reveal_picks` | siapa pun | `mask, salt` | `close_ts <= now < pick_reveal_deadline`, belum revealed, `picks_hash` cocok |
| `public_reveal_cards` | siapa pun | `Vec<CardReveal>` | `now >= close_ts`; Arena sealed: sebelum `pick_reveal_deadline` hanya boleh kalau semua entry sudah revealed; `proof.len() == depth`; leaf index = `card_indices[i]`; root cocok; kartu terakhir -> hitung fee, `-> Settled` |
| `public_cancel_round` | siapa pun (admin: kapan saja sebelum settle) | - | `AwaitingDraw` dan seed_slot sudah lewat jendela SlotHashes, atau `Open` dan `now >= settle_deadline` |
| `public_claim` | siapa pun (crank backend) | - | `Settled` -> hitung payout; `Cancelled` -> `stake_total`; token tujuan harus milik `entry.player`; entry ditutup ke `rent_payer` |
| `authority_sweep_round` | round_authority | - | semua entry sudah claim; sisa vault (fee + dust pembulatan) ke ATA treasury; tutup vault |
| `authority_faucet_mint` (belum di prototipe) | sponsor (faucet authority) | `amount` | mint tUSDC dari PDA `mint-auth` ke ATA pemain; batas per wallet ditegakkan backend |

Kenapa reveal permissionless: yang menjaga kebenaran adalah verifikasi hash, bukan siapa pengirimnya.
Sebelum `close_ts` program menolak reveal apa pun, jadi tidak ada jalan membaca jawaban lebih awal dari chain.

Potongan inti (dari prototipe):

```rust
// draw: bucket per kartu + linear probe di bitmap (deterministik, bisa dihitung ulang siapa pun)
let seed = hashing::draw_seed(r.round_id, r.seed_slot, &slot_hash, &set.merkle_root);
let bucket = set.leaf_count / r.card_count as u32;
for i in 0..r.card_count {
    let start = i as u32 * bucket;
    let rnd = (hashing::draw_rand(&seed, i) % bucket as u64) as u32;
    // idx = start + (rnd + j) % bucket, j = 0.. sampai ketemu bit used == 0 (atau allow_reuse)
}

// reveal: verifikasi Merkle
let leaf_index = r.card_indices[i as usize];
let leaf = hashing::leaf_hash(set.set_id, leaf_index, rv.outcome, &rv.meta_hash, &rv.salt);
require!(hashing::merkle_root_from_proof(leaf, leaf_index, &rv.proof) == set.merkle_root,
         BeaglyError::CommitmentMismatch);

// SlotHashes dibaca mentah: u64 count, lalu (slot u64, hash [32]) terurut terbaru dulu.
// Ambil hash dari slot terkecil yang >= seed_slot (slot bisa di-skip leader).
// Kalau entry tertua sudah > seed_slot, seed hilang dari jendela (~512 slot) -> SeedSlotExpired -> cancel.
```

`init_config` anti front-run (terkompilasi):

```rust
#[account(constraint = program.programdata_address()? == Some(program_data.key()))]
pub program: Program<'info, crate::program::Beagly>,
#[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ BeaglyError::Unauthorized)]
pub program_data: Account<'info, ProgramData>,
```

CPI token memakai gaya Anchor 1.x: `CpiContext::new(ctx.accounts.token_program.key(), TransferChecked{..})`
(program ID, bukan `AccountInfo`), signer vault = seeds `[b"round", round_id.to_le_bytes(), [bump]]`.

### 3.4 State machine ronde

```
AwaitingDraw --public_draw_round--> Open --(close_ts)--> [pick reveal window] --public_reveal_cards (semua)--> Settled --claim*--> sweep
     |                                |
     +--seed hilang / admin--> Cancelled <--now >= settle_deadline / admin--+
                                   |
                                 claim* (refund penuh)
```

Tidak ada status `Closed` tersimpan; "closed" adalah `Open && now >= close_ts`. Semua transisi dicek di satu
tempat per instruksi dengan `match` pada enum status (pola skill).

### 3.5 Matematika parimutuel dan edge case

Per kartu `c`, dengan `S = stake_per_card`, `N = entry_count`:

- `winners_c` = entry yang sudah revealed dan tebakannya benar.
- `losers_c = N - winners_c` (entry sealed yang tidak di-reveal dihitung kalah).
- Jika `winners_c == 0`: **semua** entry mendapat `S` kembali untuk kartu itu (tidak ada fee).
- Jika pemain benar: `S + floor((losers_c * S - fee_c) / winners_c)`, dengan `fee_c = floor(losers_c * S * fee_bps / 10000)`.
- Jika pemain salah: 0 untuk kartu itu.
- Payout entry = jumlah semua kartu. Dust pembulatan tetap di vault, ikut `sweep` ke treasury.

| Kasus | Hasil |
| --- | --- |
| Tidak ada yang benar di kartu c | Semua refund `S` untuk kartu c, fee 0 |
| Semua benar di kartu c | `losers = 0`, semua dapat `S` kembali, fee 0 |
| Hanya satu pemain di ronde | Benar: `S` kembali. Salah: tidak ada pemenang -> refund. Satu pemain tidak pernah rugi |
| Pemain Arena tidak me-reveal picks | Dihitung kalah (kecuali tidak ada pemenang). Klien menyimpan salt dan bisa self-reveal; backend juga meng-crank reveal |
| Backend tidak me-reveal kartu sampai `settle_deadline` | Siapa pun memanggil `public_cancel_round`, semua refund `stake_total` |
| Seed slot hilang dari SlotHashes sebelum draw | `public_cancel_round`; belum ada entry, jadi tidak ada dana terjebak |
| Rollover pool ke ronde berikut | **Tidak dipakai.** Rollover memindahkan uang pemain ke ronde yang belum mereka ikuti, menambah logika lintas-vault, dan membuat operator memegang pool. Refund lebih jujur |

Fee hanya diambil dari sisi kalah, jadi pemain yang benar tidak pernah pulang dengan kurang dari stake-nya.
Ini juga memperkuat posisi "skill game, bukan kasino": tidak ada bandar, app tidak bisa rugi, dan fee hanya
ada bila ada transfer antar pemain.

Untuk demo Arena: satu juri sendirian selalu refund. Siapkan 2 sampai 3 wallet tim yang ikut ronde demo
supaya payout nyata terlihat.

### 3.6 Events dan errors

Events (prototipe memakai `emit!`; semuanya masuk IDL dan Codama menghasilkan decoder di `events/`):
`RoundCreated`, `RoundDrawn{seed, card_indices}`, `PicksSubmitted{player, sealed, picks_mask}`,
`PicksRevealed`, `CardRevealed{card_index, leaf_index, outcome, meta_hash}`,
`RoundSettled{outcomes_mask, fee_amount}`, `RoundCancelled`, `EntryClaimed{player, correct, payout}`.

Sumber kebenaran tetap **state akun** (`Round`, `PlayerEntry`), bukan log. Skill menyarankan `emit_cpi!`
karena `emit!` bisa terpotong batas log; `emit_cpi!` belum saya kompilasi di sesi ini, jadi anggap peningkatan
P2 yang harus diuji dulu.

Errors (28 di prototipe, satu per titik gagal): `Unauthorized`, `Paused`, `FeeTooHigh`,
`InvalidCandidateSet`, `InvalidRoundParams`, `WrongRoundStatus`, `SeedSlotNotReached`, `SeedSlotExpired`,
`BadSlotHashes`, `BucketExhausted`, `PicksClosed`, `InvalidPicksMask`, `PickTypeMismatch`, `PracticeNoPicks`,
`MissingTokenAccounts`, `PickRevealWindowClosed`, `PicksAlreadyRevealed`, `PicksHashMismatch`,
`RoundNotClosed`, `PickRevealPending`, `InvalidCardIndex`, `CardAlreadyRevealed`, `InvalidOutcome`,
`InvalidProofLength`, `CommitmentMismatch`, `CannotCancelYet`, `NotClaimable`, `MathOverflow`.
Codama menghasilkan konstanta `BEAGLY_ERROR__*` untuk dipetakan ke pesan UI.

### 3.7 Model authority dan kepercayaan

| Kunci | Pemegang | Bisa | Tidak bisa |
| --- | --- | --- | --- |
| Upgrade authority program | Axel (keypair lokal) | Upgrade program (kepercayaan terbesar; diungkap di README) | - |
| `admin` | Axel | pause, rotasi round_authority/sponsor, ubah fee (maks 10%), cancel darurat (= refund) | menarik dana vault |
| `round_authority` | backend (hot key di secret env) | publish set, buat ronde, sweep fee | memilih token, mengubah outcome, menahan uang (cancel -> refund) |
| `sponsor` | backend (hot key terpisah) | bayar fee + rent entry, faucet tUSDC | apa pun di luar co-sign yang lolos validasi |
| `treasury` | wallet tim | menerima fee | - |

Kunci backend dipisah supaya kebocoran key sponsor tidak memberi kuasa atas ronde. Untuk hackathon cukup
env var berisi secret key (dimuat dengan `createKeyPairSignerFromBytes`); skill menyarankan Solana Keychain
(KMS/Vault) untuk produksi.

Asumsi kepercayaan yang tetap ada dan harus ditulis jujur di README:
1. Operator **tahu semua jawaban** (ia yang menghitung dari data CoinGecko). Program mencegah operator memilih
   token atau mengubah jawaban, tapi tidak bisa mencegah operator ikut Arena dengan wallet lain. Mitigasi:
   tidak ada posisi house, daftar kandidat lengkap dipublikasikan saat set dipensiunkan (`retired_list_hash`
   dicocokkan ke root), aturan RUG/RUN publik dan bisa dihitung ulang.
2. Isi daftar kandidat (misalnya bias ke RUG) hanya bisa diaudit setelah set dipensiunkan. Itu sebabnya
   daftar penuh + salt dirilis di akhir musim.

### 3.8 Aturan anti-bocor (onchain dan offchain)

- Onchain sebelum close hanya ada: root (tidak bisa dibalik), `card_indices` (index ke daftar rahasia yang
  sudah diacak backend sebelum di-commit), dan tebakan pemain. Outcome hanya masuk lewat argumen
  `public_reveal_cards`, yang ditolak sebelum `close_ts`.
- Backend **tidak boleh** mengirim outcome/identitas token Arena ke klien sebelum `close_ts`. Untuk Ranked,
  backend boleh membuka jawaban ke seorang pemain hanya **setelah** transaksi tebakannya terkonfirmasi
  (signature dicek di chain). Untuk Practice, setelah tebakan tercatat di DB.
- `snapshot` kartu hanya berisi data T0 + 24 jam (aturan brief bagian 6). Hash snapshot masuk ke leaf, jadi
  angka yang tampil di kartu ikut terkunci sebelum ronde.
- Daftar kandidat (leaf, salt, mapping index -> token) hanya ada di DB backend dan tidak pernah di API publik
  sampai set dipensiunkan.

### 3.9 Sponsor fee + rent

Pemain (termasuk juri) tidak perlu SOL devnet:

1. Frontend membangun transaksi dengan fee payer = `createNoopSigner(SPONSOR_ADDRESS)`, instruksi
   `player_submit_picks` dengan `rent_payer = sponsor` dan `player = wallet`, ditambah instruksi ATA
   `CreateIdempotent` bila perlu.
2. Wallet menandatangani sebagian (`partiallySignTransactionMessageWithSigners`).
3. Frontend POST base64 ke `POST /api/tx/cosign`.
4. Backend **memvalidasi** sebelum menandatangani: fee payer = sponsor; program yang dipanggil hanya
   {program beagly, ATA program}; discriminator instruksi hanya `player_submit_picks` (atau
   `authority_faucet_mint` untuk faucet); sponsor hanya muncul sebagai fee payer dan `rent_payer`; ronde
   valid dan masih open; rate limit per wallet/IP. Lalu tanda tangan sponsor, kirim, kembalikan signature.
5. Rent entry kembali ke sponsor saat `public_claim` menutup entry.

**Belum terbukti:** UX wallet populer saat menandatangani transaksi yang fee payer-nya bukan dirinya
(sebagian wallet menampilkan peringatan). Harus dicoba dengan Phantom/Solflare/Backpack di devnet di hari
pertama. Alternatif yang disebut skill adalah Kora (paymaster), tapi itu satu server tambahan; co-sign di
backend cukup untuk skala kita.

### 3.10 Pilihan USDC devnet

Circle devnet USDC **terverifikasi** dari dua sumber di sesi ini:
- Halaman Circle `developers.circle.com/stablecoins/usdc-contract-addresses`: baris "Solana Devnet" =
  `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (mainnet: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).
- `getAccountInfo` ke `api.devnet.solana.com`: owner `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` (SPL Token,
  bukan Token-2022), `decimals: 6`, mint authority `GrNg1XM2ctzeE2mXxXCfhcTUbejM8Z4z4wNVTy2FjMEz`.
- Faucet Circle (`faucet.circle.com`): "Developers can request 20 USDC on testnet every 2 hours, per address,
  and per blockchain".

Rekomendasi: **Arena memakai mint uji milik kita, tUSDC** (6 desimal, SPL Token, mint authority = PDA
`["mint-auth"]`), dengan tombol "Ambil 100 tUSDC" yang memanggil `authority_faucet_mint` lewat sponsor.
Alasannya kualitas produk, bukan waktu: juri bisa mencoba Arena dalam satu klik tanpa captcha faucet Circle
dan tanpa batas 20 USDC/2 jam. Beri label jelas "tUSDC (devnet test token)", jangan "USDC", supaya tidak
menyesatkan. Karena `Round.mint` ditentukan per ronde dan program memakai `token_interface` + `transfer_checked`,
ronde dengan Circle devnet USDC tetap bisa dibuat (misalnya satu ronde showcase), tanpa perubahan kode.

---

## 4. Randomness pemilihan token yang bisa diverifikasi

Ancaman yang ditutup: operator memilih token yang "menjebak" atau mengubah jawaban setelah melihat tebakan.

Skema (sudah dikompilasi):

1. **Commit daftar.** Backend menyusun daftar kandidat (ribuan token long tail yang lolos filter data), mengacak
   urutannya secara rahasia, menghitung leaf per token (termasuk outcome dan hash snapshot), lalu
   `authority_publish_candidates(root)`. Mulai saat itu outcome setiap kandidat terkunci.
2. **Tetapkan slot masa depan.** `authority_create_round` menyimpan `seed_slot = slot sekarang + 2`. Tidak ada
   yang tahu hash slot itu saat ronde dibuat.
3. **Draw di dalam program.** `public_draw_round` (permissionless) membaca sysvar SlotHashes, mengambil hash slot
   pertama yang diproduksi `>= seed_slot`, menghitung `seed`, lalu untuk kartu `i` memilih index di bucket
   `[i*B, (i+1)*B)` (`B = leaf_count / card_count`) mulai dari `r_i mod B` dengan linear probe melewati index
   yang sudah terpakai. Siapa pun bisa menghitung ulang dari data publik.
4. **Reveal dengan proof.** Saat reveal, program memverifikasi bahwa leaf pada index terpilih memang ada di root.

Kenapa ini opsi jujur yang paling sederhana:
- Tidak perlu oracle VRF (Switchboard/ORAO) yang menambah dependensi, biaya, dan alur callback.
- Satu-satunya kelonggaran: leader slot bisa memengaruhi hash slotnya, dan operator bisa "membuang" ronde
  dengan membiarkan draw kedaluwarsa. Keduanya hanya mengganti kartu acak dengan kartu acak lain dari daftar
  yang sudah terkunci; tidak bisa mengubah jawaban. Ronde yang dibatalkan terlihat publik di chain.
- Bucket mencegah kartu duplikat di satu ronde; bitmap mencegah kartu Arena dipakai dua kali.

Biaya: proof 12 x 32 = 384 byte per kartu. Satu `CardReveal` sekitar 454 byte, jadi dua kartu per transaksi
v0 (1232 byte). Dengan transaksi v1 (4096 byte, devnet mendukung) lima kartu muat satu transaksi. Planner
Kit memecah instruksi ke beberapa transaksi otomatis; program aman menerima reveal parsial.

---

## 5. Testing

### 5.1 Pilihan alat

| Lapisan | Alat | Alasan |
| --- | --- | --- |
| Fungsi murni (hash, Merkle, payout, parser SlotHashes) | `cargo test` biasa di `hashing.rs`/`math.rs` | Cepat, golden vector dibagi dengan TS |
| Instruksi + akun | **LiteSVM Rust** (`litesvm = "0.10.0"`, sesuai template `anchor init` 1.0.2; terbukti jalan dengan anchor-lang 1.2.2) | Template default Anchor 1.x, in-process, bisa set Clock dan sysvar |
| End-to-end backend + client Codama | **`@solana/surfpool` embedded** (1.10.0) + vitest, `createClient().use(surfpool())` | Sama dengan kode produksi (Kit + client generated), cheatcode `setTokenAccount` untuk tUSDC, `timeTravel` untuk close/deadline |
| Smoke devnet | Skrip Kit terhadap devnet | Sekali sebelum demo, tidak jadi gate |

Mollusk tidak saya rekomendasikan sebagai alat utama: kita butuh alur multi-instruksi dengan token program,
dan LiteSVM sudah jadi template.

**Temuan penting (diuji di sesi ini):** LiteSVM 0.10.0 **tidak** memperbarui SlotHashes saat `warp_to_slot`.
Akunnya ada (20.488 byte) tapi hanya berisi 1 entry (slot 0) setelah warp ke 50 dan 1000. Jadi tes draw harus
menulis SlotHashes sendiri (`svm.set_account` dengan byte buatan, atau `set_sysvar::<SlotHashes>`). Perilaku
SlotHashes di Surfpool **belum terbukti**; tes integrasi pertama harus memastikannya, dan kalau tidak
terisi, pakai cheatcode `setAccount` untuk sysvar itu.

### 5.2 Tes wajib

Instruksi (LiteSVM):
1. `init_config` gagal bila signer bukan upgrade authority.
2. `create_round` menolak kombinasi kind/set/stake yang salah, `card_count` 0 atau > 10, `close_ts <= open_ts`.
3. `draw`: hasil index sama dengan perhitungan TS dari SlotHashes buatan; tidak ada duplikat; bitmap
   bertambah; set Practice tidak menandai bitmap; `SeedSlotNotReached`; `SeedSlotExpired` -> cancel bisa.
4. `submit_picks`: sebelum open/sesudah close ditolak; mask di luar `card_count` ditolak; dobel submit ditolak
   (`init`); plain di ronde sealed ditolak; Practice ditolak; saldo tUSDC berpindah tepat `S * card_count`.
5. `reveal_picks`: hash salah ditolak; sebelum close ditolak; setelah deadline ditolak.
6. `reveal_cards`: **sebelum close ditolak** (inti anti-bocor); proof salah/panjang salah/outcome 2 ditolak;
   reveal parsial lalu sisanya -> `Settled`; reveal kartu yang sama dua kali ditolak; sealed dengan pick
   belum lengkap ditolak sebelum deadline.
7. Payout: tabel edge case 3.5 satu tes per baris (tidak ada yang benar, semua benar, satu pemain,
   entry tidak revealed, fee hanya dari sisi kalah); invariant `total_paid + fee_amount + dust == total_staked`.
8. `cancel`: tidak bisa sebelum `settle_deadline` (kecuali admin); setelah cancel semua claim = `stake_total`.
9. `claim`: dobel claim gagal (entry tertutup); token tujuan milik orang lain ditolak; rent kembali ke sponsor.
10. `sweep`: gagal bila masih ada entry belum claim; vault tertutup; treasury menerima sisa.
11. Golden vector hash (Rust dan TS).
12. Ukur CU `draw` (probing terburuk) dan `reveal_cards` dengan depth 12. **Belum diukur.**

Integrasi (Surfpool embedded): alur penuh Ranked dan Arena dari backend (publish -> create -> draw -> 3 wallet
submit lewat endpoint co-sign -> close lewat `timeTravel` -> reveal crank -> settle -> claim crank -> sweep),
plus verifikasi klien Practice terhadap root onchain.

Load test (aturan tim: wajib sebelum push/merge): N wallet paralel memanggil `/api/tx/cosign` untuk satu ronde
(akun `Round` adalah hot write account, semua submit menulisnya), ukur latensi dan error; plus crank claim untuk
N entry. Jalankan di lokal (Surfpool), bukan devnet.

---

## 6. Client, backend, frontend

### 6.1 Codama -> `@beagly/client`

Sudah dicoba di sesi ini: `rootNodeFromAnchor(idl)` + `renderVisitor(outDir)` dari IDL prototipe menghasilkan
`src/generated/{accounts,instructions,types,events,errors,pdas,programs}` dan `package.json` dengan dependensi
`@solana/program-client-core ^8.5.0` dan peer `@solana/kit ^8.5.0`. Contoh API yang keluar:
`getPlayerSubmitPicksInstructionAsync` (PDA entry diturunkan otomatis), `fetchRound`, `getRoundSize()` (393),
`findEntryPda`, `findVaultPda`, `findConfigPda`, `findCandidateSetPda`, decoder event.

Catatan: PDA `round` tidak ikut di `pdas/` karena seed-nya dari argumen instruksi. Tambahkan helper manual
`findRoundPda(roundId)` di `packages/beagly-client/src/pdas.ts`.

Skrip generate (`packages/beagly-client/scripts/generate.mjs`):

```js
import { createFromRoot } from 'codama';
import { rootNodeFromAnchor } from '@codama/nodes-from-anchor';
import { renderVisitor } from '@codama/renderers-js';
import { readFileSync } from 'node:fs';
const idl = JSON.parse(readFileSync(new URL('../idl/beagly.json', import.meta.url), 'utf8'));
await createFromRoot(rootNodeFromAnchor(idl)).accept(renderVisitor(new URL('../src', import.meta.url).pathname));
```

### 6.2 Backend (Dimas): Kit untuk round worker

```ts
import { createClient, createKeyPairSignerFromBytes } from '@solana/kit';
import { signer } from '@solana/kit-plugin-signer';
import { solanaRpc } from '@solana/kit-plugin-rpc';

const authority = await createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(process.env.ROUND_AUTHORITY_SECRET_KEY!)));
export const chain = await createClient()
  .use(signer(authority))
  .use(solanaRpc({ rpcUrl: process.env.SOLANA_RPC_URL!, transactionConfig: { version: 1 } }));
// chain.sendTransaction([ix]) / chain.sendTransactions([...]) memecah reveal ke beberapa tx bila perlu
```

Devnet menjalankan Agave 4.5.0, jadi v1 aman untuk transaksi backend. Untuk tes lokal pakai `@solana/surfpool`
embedded (CLI 1.0.0 yang terpasang belum mendukung v1). Transaksi wallet pemain memakai v1 hanya bila
`connected.supportedTransactionVersions.has(1)`, selain itu v0 (transaksi kita kecil, muat 1232 byte).

Tugas worker (cron, idempoten, semua dicatat di tabel `rounds`):
- buat ronde Arena berikutnya sebelum `open_ts`, lalu draw setelah >= 2 slot;
- buat ronde Practice berkala (kartu Practice disajikan dari ronde yang sudah ter-draw);
- Daily Challenge = ronde Ranked 5 kartu, buka 00:00 WIB (17:00 UTC), tutup 24 jam kemudian;
- setelah `close_ts`: reveal picks Arena (dari salt yang dikirim klien), reveal kartu, claim untuk semua entry,
  sweep;
- jika gagal sampai `settle_deadline`: panggil cancel lalu claim (refund).

### 6.3 Frontend (Izhar): wallet di Next.js

Sesuai skill: `@solana/kit-plugin-wallet` (Wallet Standard) + `@solana/react` 8, bukan `@solana/wallet-adapter-*`
dan bukan `@solana/client`/`@solana/react-hooks`. Peer-dep plugin wallet 0.23.0 meminta **React ^19.3.1**,
jadi pastikan versi React di Next.js memenuhinya.

- Muat provider wallet hanya di rute Ranked/Arena (komponen `'use client'`), supaya Practice ringan dan
  tidak tergantung wallet.
- Hook: `useWallets`, `useConnectedWallet`, `useConnect`, `useDisconnect`, `WalletReadyGate` dari
  `@solana/kit-plugin-wallet/react`; `useClient<AppClient>()` dan `useAction` dari `@solana/react`.
- Kirim tebakan lewat alur sponsor 3.9, bukan `client.sendTransaction` langsung (yang akan menjadikan wallet
  fee payer).

### 6.4 Juri tanpa wallet

Practice berjalan penuh tanpa wallet, dan tetap memakai Solana secara berarti:
- Setiap kartu menampilkan panel "Terverifikasi di Solana": frontend mengambil `CandidateSet.merkle_root` dan
  `Round.card_indices` lewat `fetchCandidateSet`/`fetchRound` (RPC devnet publik dari browser), menerima
  preimage + proof dari backend setelah swipe, lalu menghitung ulang `leafHash` -> `rootFromProof` di browser
  dan membandingkan. Tampilkan juga waktu publikasi root, `seed_slot`, dan link Explorer ke transaksi
  publish dan draw. Pesannya: "jawaban ini dikunci di chain sebelum kamu melihat kartunya".
- CTA berikutnya: "Main Ranked/Arena" (connect wallet, tanpa SOL karena disponsori, tUSDC dari faucet).

### 6.5 Solana Actions / Blinks (P2)

Nilai untuk juri: kriteria Solana integration menyebut Actions/Blinks secara eksplisit, dan share card ke X
memang ada di brief. Bentuk yang masuk akal: **Blink Daily Challenge**. `GET /api/actions/daily` mengembalikan
metadata (gambar 5 kartu, judul), 5 parameter `radio` RUG/RUN; `POST` membangun transaksi
`player_submit_picks` (mask dari parameter) dengan sponsor sebagai fee payer, dan `GET /actions.json` di root.

Yang terverifikasi: tipe spec ada di `solana-developers/solana-actions` (`ActionGetResponse`,
`ActionPostRequest`, `LinkedAction`, parameter `radio`/`select`, action chaining). Paket SDK `@solana/actions`
1.6.6 terakhir diubah 2025-06-02 dan bergantung `@solana/web3.js ^1.61.0`, jadi lebih baik menulis JSON-nya
langsung dan membangun transaksi dengan Kit. Halaman Actions di solana.com yang ditautkan README repo itu sekarang
redirect ke halaman daftar tools yang tidak mencantumkan Actions.

**Belum terbukti:** apakah Blink di-unfurl di X untuk program devnet yang tidak terdaftar di registry Dialect,
dan apakah wallet menerima transaksi Action yang sudah ditandatangani sebagian oleh sponsor. Fallback yang
tetap berguna: link share biasa dengan OG image kartu yang membuka app.

---

## 7. Monorepo

### 7.1 Layout

```
beagly/
├── package.json                # private, scripts turbo
├── pnpm-workspace.yaml         # packages: [contract, backend, frontend, packages/*]
├── turbo.json
├── .env.example                # tanpa nilai asli
├── contract/                   # Anchor workspace (Cargo workspace sendiri)
│   ├── Anchor.toml
│   ├── Cargo.toml              # [workspace] members = ["programs/*"], resolver = "2", profile.release overflow-checks
│   ├── Cargo.lock              # COMMIT
│   ├── rust-toolchain.toml     # 1.89.0 (dari anchor init)
│   ├── package.json            # @beagly/contract: build, test, idl:sync (tanpa mocha/ts-mocha bawaan init)
│   └── programs/beagly/
│       ├── Cargo.toml
│       ├── src/{lib.rs, constants.rs, error.rs, events.rs, hashing.rs, math.rs}
│       ├── src/state/{config.rs, candidate_set.rs, round.rs, entry.rs}
│       ├── src/instructions/{admin/*, authority/*, player/*, public/*}.rs
│       └── tests/{common/mod.rs, draw.rs, picks.rs, reveal.rs, payout.rs, cancel.rs}   # LiteSVM
├── packages/
│   ├── beagly-client/          # @beagly/client: hasil Codama (di-commit) + helper manual
│   │   ├── idl/beagly.json     # salinan IDL (di-commit)
│   │   ├── scripts/generate.mjs
│   │   └── src/{generated/**, pdas.ts, index.ts}
│   ├── shared/                 # @beagly/shared: hash.ts, merkle.ts, constants.ts (program id, mint, domain), tipe kartu
│   └── e2e/                    # vitest + @solana/surfpool embedded + load test
├── backend/                    # Dimas
└── frontend/                   # Izhar (Next.js)
```

Template `--template multiple` dari `anchor init` sudah memberi `constants.rs`, `error.rs`, `instructions.rs`
+ `instructions/`, `state.rs`; tinggal dipecah lebih lanjut. Hapus `migrations/`, `app/`, `tsconfig.json`
mocha, dan dependensi `chai/mocha/ts-mocha` bawaan init karena tes kita Rust + vitest.

### 7.2 Sinkronisasi IDL -> client

```jsonc
// contract/package.json
"scripts": {
  "build": "NO_DNA=1 anchor build",
  "test": "NO_DNA=1 anchor build && cargo test",
  "idl:sync": "cp target/idl/beagly.json ../packages/beagly-client/idl/beagly.json && pnpm --filter @beagly/client generate"
}
```

- Client hasil generate **di-commit**, supaya Vercel (tanpa toolchain Rust) bisa build frontend/backend.
  Turbo pipeline frontend/backend **tidak** bergantung pada `contract#build`.
- CI: `anchor build && pnpm idl:sync && git diff --exit-code packages/beagly-client` untuk menangkap client
  yang ketinggalan.
- Program ID hidup di tiga tempat yang harus sama: `declare_id!` (diatur `anchor keys sync`), `Anchor.toml`,
  dan IDL (`address`). Client Codama membaca dari IDL, `packages/shared/constants.ts` re-export dari client.

### 7.3 Anchor.toml (devnet)

```toml
[toolchain]
anchor_version = "1.2.2"
package_manager = "pnpm"

[features]
resolution = true
skip-lint = false

[programs.localnet]
beagly = "<PROGRAM_ID>"

[programs.devnet]
beagly = "<PROGRAM_ID>"

[provider]
cluster = "devnet"
wallet = "~/.config/solana/beagly-deployer.json"

[scripts]
test = "cargo test"
```

Bentuk dasar (`[toolchain]`, `[features] resolution/skip-lint`, `[programs.localnet]`, `[provider]`,
`[scripts] test = "cargo test"`, `[hooks]`) persis seperti hasil `anchor init` 1.0.2; `[programs.devnet]` dan
`anchor_version` adalah tambahan (yang kedua mengikuti saran warning CLI).

### 7.4 Keypair program dan deploy devnet

- `.gitignore` root sudah mengabaikan `**/*-keypair.json`, `contract/target/`, `id.json`, `.surfpool/`.
  `anchor init` membuat keypair program di `target/deploy/<nama>-keypair.json` (mode 0600).
- Simpan keypair program di luar repo, misalnya `~/.config/beagly/beagly-program-keypair.json`, cadangkan di
  password manager tim. Hanya Axel yang memegang. Tanpa file ini program tidak bisa di-upgrade.

Langkah:
1. `solana-keygen new -o ~/.config/solana/beagly-deployer.json`; isi >= 3 SOL devnet (faucet.solana.com atau
   `solana airdrop`, kena rate limit).
2. `solana-keygen new -o ~/.config/beagly/beagly-program-keypair.json`, salin ke
   `contract/target/deploy/beagly-keypair.json`, lalu `anchor keys sync`.
3. `anchor build`, lalu `anchor deploy --provider.cluster devnet`. Di Anchor 1.x `deploy` ikut meng-upload
   IDL ke Program Metadata (opsi `--no-idl` untuk mematikan); update berikutnya `anchor idl upgrade`.
4. `pnpm --filter backend run init:devnet`: `init_config` (ditandatangani deployer = upgrade authority),
   buat mint tUSDC dengan authority PDA `mint-auth`, ATA treasury, publish candidate set Practice dan Arena.
5. `pnpm --filter @beagly/contract idl:sync` dan commit client.
6. Smoke test devnet: satu ronde Ranked dan satu Arena dengan 2 wallet tim.
7. Upgrade program: `anchor deploy` lagi. Perubahan layout akun pakai `_reserved`; perubahan besar = set/round
   baru, bukan migrasi.

### 7.5 Env vars

| Variabel | Dipakai di | Rahasia | Isi |
| --- | --- | --- | --- |
| `SOLANA_RPC_URL`, `SOLANA_WS_URL` | backend | ya (bila RPC berbayar) | RPC devnet khusus (publik kena rate limit) |
| `BEAGLY_PROGRAM_ID` | backend | tidak | |
| `ROUND_AUTHORITY_SECRET_KEY` | backend worker | **ya** | array byte JSON |
| `SPONSOR_SECRET_KEY` | backend API co-sign + faucet | **ya** | array byte JSON, kunci terpisah |
| `SALT_MASTER_KEY` | backend | **ya** | 32 byte hex, untuk HMAC salt leaf |
| `ARENA_MINT` (tUSDC), `CIRCLE_DEVNET_USDC_MINT` | backend | tidak | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| `TREASURY_ADDRESS` | backend | tidak | |
| `FAUCET_AMOUNT`, `FAUCET_COOLDOWN_HOURS` | backend | tidak | |
| `DATABASE_URL` | backend | ya | |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | frontend | tidak | RPC baca-saja |
| `NEXT_PUBLIC_SOLANA_CHAIN` | frontend | tidak | `solana:devnet` |
| `NEXT_PUBLIC_BEAGLY_PROGRAM_ID`, `NEXT_PUBLIC_ARENA_MINT`, `NEXT_PUBLIC_SPONSOR_ADDRESS` | frontend | tidak | |
| `NEXT_PUBLIC_EXPLORER_CLUSTER` | frontend | tidak | `devnet` |

Tidak satu pun secret boleh berawalan `NEXT_PUBLIC_`. Keypair deployer dan program hanya di mesin Axel.

---

## 8. Urutan build (P0 -> P1 -> P2)

Ini urutan pengerjaan, bukan daftar potong. Targetnya versi lengkap di bawah.

**P0: loop terverifikasi end-to-end**
- Program: config, candidate set, create/draw (SlotHashes), `reveal_cards` (Merkle), cancel, ronde Practice
  dan Ranked (plain picks), events, semua error.
- `packages/shared` hash + Merkle + golden vectors; `@beagly/client` dari Codama.
- Backend: builder daftar kandidat + root, worker ronde, endpoint kartu (tanpa bocor), endpoint co-sign sponsor.
- Frontend: panel verifikasi Practice, connect wallet, submit picks Ranked bersponsor.
- Deploy devnet + tes LiteSVM wajib (5.2 poin 1-6, 8, 11).

**P1: Arena USDC**
- Stake + vault, sealed picks + reveal crank + self-reveal klien, payout parimutuel, claim crank, sweep, mint
  tUSDC + faucet. Tes 5.2 poin 7, 9, 10, integrasi Surfpool penuh, load test.
- UI: countdown close, hasil settle, payout, refund, link Explorer.

**P2: distribusi dan audit**
- Blink Daily Challenge, leaderboard dari events/akun, halaman audit set yang dipensiunkan (daftar penuh +
  salt + cek `retired_list_hash`), `emit_cpi!`, reveal 5 kartu dalam satu transaksi v1, ronde showcase dengan
  Circle devnet USDC.

---

## 9. Risiko dan mitigasi

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| CLI Anchor 1.0.2 vs crate 1.2.2 | Build/IDL berperilaku beda | `avm use 1.2.2` + `anchor_version` di Anchor.toml + commit `Cargo.lock` |
| Surfpool CLI 1.0.0 lama | `anchor test`/localnet tanpa v1 | Tes integrasi pakai `@solana/surfpool` 1.10.0 embedded; install ulang CLI via skrip resmi |
| SlotHashes di LiteSVM tidak terisi (terbukti) / Surfpool (belum terbukti) | Tes draw palsu-hijau atau gagal | Tulis SlotHashes buatan di tes; cek Surfpool di tes integrasi pertama |
| Wallet menolak/memperingatkan transaksi dengan fee payer sponsor | Juri bingung | Uji Phantom/Solflare/Backpack di hari pertama; fallback: wallet bayar fee sendiri + tombol airdrop devnet |
| Kunci sponsor disalahgunakan lewat co-sign | SOL sponsor terkuras | Validasi instruksi ketat (3.9), rate limit, saldo sponsor dibatasi, rent kembali saat claim |
| Operator tahu jawaban | Klaim fairness | Disclosure README, tanpa posisi house, publikasi daftar saat set dipensiunkan |
| Arena demo dengan satu pemain selalu refund | Demo payout tidak terlihat | Ronde demo diisi 2-3 wallet tim |
| Akun `Round` hot write | Submit serentak diserialisasi | Skala hackathon aman; ukur di load test; sharding counter bila perlu |
| CU draw/reveal belum diukur | Transaksi gagal di devnet | Ukur di LiteSVM, set CU limit dari simulasi |
| RPC devnet publik rate limit | Worker/klien gagal | RPC devnet khusus untuk backend; frontend hanya baca ringan |
| Upgrade authority satu orang | Trust | Diungkap di README; pertimbangkan multisig pasca-hackathon |
| Legal (mode berbayar) | Persepsi judi | Pitch Practice/Ranked sebagai jalur utama, Arena hanya token uji devnet |
| Reverse-search token dari kartu | Jawaban bocor di Arena | Bukan ranah program: sembunyikan nama/ticker/alamat/tanggal, kandidat ribuan, batas waktu per kartu |

---

## 10. Yang belum terbukti (harus dicek saat implementasi)

1. Perilaku SlotHashes di Surfpool (embedded 1.10.0).
2. UX wallet untuk transaksi dengan fee payer sponsor dan dukungan v1 di wallet yang dipakai juri.
3. CU `public_draw_round` pada probing terburuk dan `public_reveal_cards` depth 12.
4. `emit_cpi!` di Anchor 1.2.2 (belum dikompilasi di sesi ini).
5. Unfurl Blink di X untuk program devnet dan Action dengan transaksi yang ditandatangani sebagian.
6. `anchor build`/`anchor deploy` setelah `avm use 1.2.2` dengan Solana CLI 3.0.13 (crate 1.2.2 + CLI 1.0.2 sudah
   terbukti build; CLI 1.2.2 belum dicoba).

---

## Lampiran A: hasil `anchor init` (Anchor CLI 1.0.2)

Perintah: `NO_DNA=1 anchor init beagly-exp --package-manager pnpm --no-git`, lalu `anchor build`.
Opsi default yang terlihat di `anchor init --help`: `--template multiple`, `--test-template litesvm`,
package manager default `yarn`. Saat instalasi JS dengan pnpm muncul `npm error Cannot read properties of null
(reading 'matches')`, tapi workspace tetap terbentuk dan `node_modules` terisi.

```
.
├── .gitignore              # .anchor .DS_Store target **/*.rs.bk node_modules test-ledger .yarn .surfpool
├── .prettierignore
├── Anchor.toml
├── Cargo.toml              # [workspace] members=["programs/*"], resolver="2"; profile.release overflow-checks=true, lto="fat", codegen-units=1
├── Cargo.lock              # muncul setelah build
├── app/                    # kosong
├── migrations/deploy.ts    # import * as anchor from "@anchor-lang/core"
├── package.json            # dependencies @anchor-lang/core ^1.0.2; dev: chai, mocha, ts-mocha, typescript ^5.7.3, prettier
├── pnpm-lock.yaml
├── pnpm-workspace.yaml     # allowBuilds: bufferutil, utf-8-validate ("set this to true or false")
├── rust-toolchain.toml     # channel = "1.89.0", components rustfmt+clippy, profile minimal
├── tsconfig.json           # types mocha/chai, commonjs, es6
├── programs/beagly-exp/
│   ├── Cargo.toml          # anchor-lang = "1.0.2"; dev: litesvm 0.10.0, solana-message 3.0.1, solana-transaction 3.0.2, solana-signer 3.0.0, solana-keypair 3.0.1
│   ├── src/constants.rs    # #[constant] pub const SEED: &str = "anchor";
│   ├── src/error.rs        # #[error_code] enum ErrorCode
│   ├── src/instructions.rs
│   ├── src/instructions/initialize.rs
│   ├── src/lib.rs          # declare_id!, #[program]
│   ├── src/state.rs        # kosong
│   └── tests/test_initialize.rs   # LiteSVM: include_bytes!("../../../target/deploy/beagly_exp.so"), VersionedTransaction legacy
└── target/
    ├── deploy/beagly_exp-keypair.json   # dibuat saat init
    ├── deploy/beagly_exp.so             # setelah build
    ├── idl/beagly_exp.json              # setelah build
    └── types/beagly_exp.ts              # setelah build
```

Anchor.toml hasil init:

```toml
[toolchain]
package_manager = "pnpm"

[features]
resolution = true
skip-lint = false

[programs.localnet]
beagly_exp = "Ayni7nUJ65ELiMWLjjmyAYVj9K4X63JewLHd9WdYh8do"

[provider]
cluster = "localnet"
wallet = "~/.config/solana/id.json"

[scripts]
test = "cargo test"

[hooks]
```

`anchor build` menjalankan juga `cargo test` (profil `test`) untuk IDL build; IDL berisi
`address`, `metadata{name,version,spec}`, `instructions` (discriminator 8 byte), `errors` (mulai 6000), `constants`.
