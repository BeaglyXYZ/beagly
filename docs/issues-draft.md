# Draft issue Beagly

> Draft untuk di-review Axel, 12 Des 2026. **Belum ada issue yang dibuat di GitHub.**
> Dasar: `docs/README.md` dan `docs/research/*`. P0/P1/P2 adalah **urutan pengerjaan, bukan daftar potong**.
> Targetnya versi lengkap.
> Judul issue dalam bahasa Inggris (repo publik); isi boleh Indonesia.
> Alur kerja: 1 branch = 1 PR ke `main` (satu issue, atau beberapa yang sangat terkait), wajib `git pull` sebelum push (`docs/team/git-workflow.md`).
> Kebijakan data CoinGecko dan Arena berbasis poin: `docs/team/coingecko-policy.md`.
> Diskusi lintas orang lewat Human API (`docs/team/human-api-workflow.md`): utas `beagly:api-contract`,
> `beagly:idl`, `beagly:design`, `beagly:deploy`, lalu `beagly#N` per issue.

Kode: **A** = Axel (program, client, submit), **D** = Dimas (backend, data), **I** = Izhar (frontend, brand, demo).

---

## Bersama (dikerjakan pertama)

### S1. `docs: API contract between backend and frontend` (D + I, review A) [P0]
Tulis bentuk respons untuk kartu (tanpa identitas), reveal (seri time-lapse, nama asli, outcome, proof),
Detective, progres, dan leaderboard. Taruh tipenya di `@beagly/shared` supaya backend dan frontend memakai tipe yang sama.
- [ ] Tipe di `packages/shared/src/api.ts`, disetujui kedua pihak di utas `beagly:api-contract`
- [ ] Setiap angka kartu membawa `source` (endpoint + waktu), dan nilai tidak diketahui = `null`
- [ ] Mock data dari `docs/research/data/sample-pools.json` agar frontend bisa jalan sebelum backend siap

---

## Axel

### A0. `chore: CI and branch rules` [P0]
Scaffold sudah di `main` (commit pertama, 12 Des). Dimas sudah diundang sebagai collaborator.
- [ ] Pasang GitHub App Human API untuk repo (harus pemilik org), lalu bagikan tautan undangan tim
- [ ] Lindungi `main`: wajib PR, tidak boleh push langsung (repo privat di org gratis mungkin butuh plan Team; kalau tidak bisa, aturan dijaga manual)
- [ ] CI: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `anchor build`, dan cek drift client (`idl:sync` lalu `git diff --exit-code`)
- [ ] Secret scanning: tidak ada `.env`, keypair, atau key di riwayat

### A1. `chore(contract): settle the Anchor toolchain` [P0]
Terbukti 12 Des: CLI 1.0.2 + crate 1.2.2 + platform-tools v1.52 + LiteSVM 0.10 lulus build dan tes.
CLI 1.2.2 (platform-tools v1.57) menghasilkan `.so` yang ditolak LiteSVM 0.10; LiteSVM 0.18 butuh rustc 1.97.
- [ ] Putuskan: tetap di kombinasi yang terbukti, atau naikkan semua (CLI 1.2.2, Rust ≥ 1.97, LiteSVM 0.18) dan buktikan dengan tes
- [ ] Upgrade Surfpool CLI (1.0.0 → ≥ 1.5) lewat skrip resmi
- [ ] Catat hasilnya di `contract/CLAUDE.md`

### A2. `feat(contract): config, candidate set and Merkle commitment` [P0]
Port dari `docs/research/prototype/` dan desain §3.
- [ ] `init_config`, `authority_publish_candidates` (merkle_root, set kind Practice/Arena, jumlah leaf)
- [ ] `hashing.rs` dengan golden vector yang sama dengan `packages/shared/src/hash.test.ts`
- [ ] Tes LiteSVM: root tersimpan, hanya authority yang boleh publish

### A3. `feat(contract): rounds and verifiable card draw from SlotHashes` [P0]
- [ ] `authority_create_round` (seed_slot ≥ now+2, open/close/settle_deadline, jumlah kartu)
- [ ] `public_draw_round`: seed dari SlotHashes, satu bucket per kartu, bitmap `used` untuk set Arena
- [ ] Tes menulis SlotHashes sintetis (LiteSVM tidak mengisinya); ukur CU draw terburuk

### A4. `feat(contract): signed picks, plain and sealed, with sponsored fees` [P0]
- [ ] `player_submit_picks` satu transaksi untuk semua kartu (mask `u16`), Ranked plain dan Arena sealed
- [ ] Fee payer dan rent payer = sponsor; pemain cukup menandatangani
- [ ] `public_reveal_picks` untuk Arena setelah close
- [ ] Tes: submit setelah close ditolak, submit dua kali ditolak, reveal salah ditolak

### A5. `feat(contract): reveal cards, settle and cancel` [P0]
- [ ] `public_reveal_cards` dengan Merkle proof, hanya setelah `close_ts`
- [ ] Settle; `public_cancel_round` oleh siapa pun setelah `settle_deadline`
- [ ] Tidak ada outcome yang terbaca atau di-emit sebelum close (tes)
- [ ] Ukur CU reveal (depth 12); reveal 5 kartu dalam satu transaksi v1 bila muat

### A6. `feat(contract): Arena parimutuel pool with points` [P1]
Arena memakai poin onchain yang tidak bisa ditransfer, bukan USDC (`docs/team/coingecko-policy.md` §3).
- [ ] Akun `Profile` per pemain dengan saldo poin; poin awal diberikan saat profil dibuat
- [ ] Stake poin per kartu, parimutuel per kartu, potongan hanya dari sisi kalah
- [ ] Edge case: tidak ada yang benar (refund), semua benar (stake kembali), satu pemain (stake kembali), cancel (refund)
- [ ] `public_claim` (crank) yang bisa dipanggil siapa pun
- [ ] Tidak ada instruksi yang memindahkan poin antar pemain di luar settle

### A7. `feat(client): Codama client and helpers` [P0]
- [ ] `idl:sync` setelah tiap perubahan program; client di-commit
- [ ] `findRoundPda(roundId)` dan helper lain yang tidak diturunkan Codama
- [ ] Umumkan perubahan IDL di utas `beagly:idl`

### A8. `chore(contract): devnet deploy and init script` [P0]
- [ ] Keypair program dan deployer di luar repo (`~/.config/beagly/`), dicadangkan
- [ ] `anchor keys sync`, deploy (≥ 3 SOL devnet), tx dan program ID dicatat di PR
- [ ] Skrip init bersama Dimas: config dan publish candidate set
- [ ] Jalankan checklist keamanan skill `solana-dev` sebelum deploy; smoke test satu ronde Ranked dan satu Arena

### A9. `feat: Daily Challenge Blink` [P2] (dengan Dimas)
- [ ] `GET/POST /api/actions/daily` dan `/actions.json` sesuai spec Actions, transaksi dibangun dengan Kit
- [ ] Buktikan unfurl di X untuk program devnet; kalau gagal, fallback link share dengan OG image

### A10. `docs: get written answers from CoinGecko` [P0, segera]
Kebijakan sudah diputuskan dan dipatuhi tanpa menunggu jawaban (`docs/team/coingecko-policy.md`). Jawaban hanya bisa
melonggarkannya.
- [ ] Kirim pesan di §4 dokumen itu ke Telegram builders (atau support@coingecko.com)
- [ ] Simpan jawabannya di `docs/research/hackathon-rules-attribution.md`; kalau ada yang berubah, PR yang mengubah kebijakan

### A11. `docs: README and submission` [P0, terakhir]
- [ ] README: setup, `.env.example`, "How CoinGecko API is used", "How Solana is used", aturan RUG/RUN versi publik, 2–4 screenshot/GIF, bagian AI usage
- [ ] Atribusi di setiap layar dicek
- [ ] Build in public di X (tag @coingecko_api dan @superteam)
- [ ] Submit di Superteam Earn

---

## Dimas

### D1. `feat(backend): database schema and migrations` [P0]
- [ ] Postgres (pilih host): `tokens`, `snapshots` (setiap field menyimpan sumber), `outcomes` (`rule_version`),
      `candidate_sets`, `rounds`, `picks`, `users`
- [ ] Data CoinGecko di Postgres terenkripsi at rest; setiap nilai menyimpan endpoint dan `fetched_at`
- [ ] Skrip `purge:coingecko` yang menghapus semua data bersumber CoinGecko (`docs/team/coingecko-policy.md` §1)

### D2. `feat(backend): CoinGecko client with rate limit and accounting` [P0]
- [ ] Batas ≤ 400 RPM dengan antrian, retry 429/5xx, pencatatan call per tugas
- [ ] Key hanya lewat `src/env.ts`; tes bahwa key tidak pernah muncul di log atau respons
- [ ] Job refresh harian (≤ 24 jam) untuk semua kartu di deck aktif; kartu yang gagal diambil ulang ditarik dari deck

### D3. `feat(backend): historical card pipeline` [P0]
Berdasarkan `docs/research/dataset-feasibility.md` dan `coingecko-onchain-market.md`.
- [ ] Discovery megafilter per venue dengan jendela umur sempit. **Buktikan dulu kedalaman paging** (dua riset berbeda: halaman 519 vs halaman 50 kosong)
- [ ] OHLCV `hour` (limit 1000, `before_timestamp`) untuk kartu, reveal, dan outcome; gabungkan seri pool migrasi pump.fun
- [ ] Fitur 24 jam pertama dari `trades/range`: buy/sell, wallet unik, porsi sell, jam aktif
- [ ] `liquidity_events` untuk PumpSwap/DAMM v2 (LP ditarik dev)
- [ ] Tidak memakai filter metrik megafilter (semuanya nilai hari ini)

### D4. `feat(backend): RUG/RUN rule engine and signal check` [P0]
- [ ] R7 v1 (30 hari) dan R6 (7 hari) persis seperti `dataset-feasibility.md` §5, dengan tes dari `sample-pools.json`
- [ ] **Ukur kekuatan sinyal kartu**: fitur mana yang membedakan RUG dan RUN. Kalau OHLCV saja, peluangnya hampir rata (17/24, 17/24, 20/24). Laporkan sebelum kartu dikunci
- [ ] Putuskan horizon bersama Axel (keputusan #1 di `docs/README.md`)

### D5. `feat(backend): live recorder for real 24h snapshots` [P1]
- [ ] WebSocket `OnchainNewToken` (Analyst: 10 socket, 0,1 kredit per respons)
- [ ] Di umur 24 jam: token info (mint/freeze), `top_holders`, `trades/range`
- [ ] Settle di 7 hari (R6), lalu 30 hari; kartu Live tampil "menunggu hasil" sampai settle
- [ ] Semua data diambil sebelum key Analyst berakhir 31 Des 2026

### D6. `feat(backend): deck builder and candidate commitment` [P0]
- [ ] Sampling: volume ≥ $10k, aktif ≥ 12 jam, deck 60 RUG : 40 RUN, distribusi rata per venue dan minggu
- [ ] Set Practice dan Arena terpisah; salt per leaf dari HMAC `SALT_MASTER_KEY`
- [ ] Merkle tree memakai `@beagly/shared` (golden vector sama), publish root lewat `@beagly/client`

### D7. `feat(backend): card and reveal API without leaks` [P0]
- [ ] Kartu: tanpa nama, ticker, alamat, tanggal, atau nilai saat ini; ID kartu tidak bisa dipetakan ke token
- [ ] Tes yang gagal kalau ada field terlarang di respons kartu
- [ ] Reveal: seri time-lapse hari 1–30, nama asli, outcome, Merkle proof, sumber tiap angka
- [ ] Load test lokal untuk endpoint kartu

### D8. `feat(backend): round worker` [P0]
- [ ] Buat, undi, reveal, settle, claim, dan cancel ronde lewat `@beagly/client` + Kit; idempoten dan dicatat
- [ ] Daily Challenge buka 00:00 WIB (17:00 UTC), 5 kartu, 2–4 RUG
- [ ] Tes integrasi dengan `@solana/surfpool` embedded

### D9. `feat(backend): sponsor co-sign` [P0]
- [ ] Endpoint co-sign: validasi ketat (program, instruksi, akun, tanpa transfer lain) sebelum sponsor menandatangani
- [ ] Pembuatan `Profile` (dengan poin awal) ikut disponsori, batas satu per wallet
- [ ] Load test: N wallet paralel ke satu ronde (`Round` adalah hot account)

### D10. `feat(backend): Detective` [P1]
- [ ] Input hanya snapshot kartu + statistik token berprofil mirip; output 2–4 poin bahasa awam
- [ ] Setiap angka harus ada di input (validasi), dengan link sumber; jawaban yang menyebut data lain dibuang
- [ ] Batas pemakaian per hari; key AI hanya di server; model diputuskan tim

### D11. `feat(backend): progress and leaderboard` [P2]
- [ ] Poin, streak, akurasi (Practice di DB, Ranked dari data onchain)
- [ ] Leaderboard harian dan total

### D12. `chore(backend): deploy` [P0]
- [ ] Production dari `main`; uji sebelum merge lewat preview/devnet (tidak ada branch staging)
- [ ] Health check `/v1/health/coingecko`; secret di platform, tidak di repo

---

## Izhar

### I1. `design: product name, brand and design system` [P0]
- [ ] Nama final (working title: Rug or Run, repo: Beagly), logo, warna, tipografi
- [ ] Nada bahasa untuk pemula: tanpa jargon, angka dijelaskan dengan kalimat biasa

### I2. `feat(app): app shell and onboarding` [P0]
- [ ] Mobile-first; Practice langsung tanpa wallet sebagai jalur utama
- [ ] Penjelasan singkat aturan main dan aturan RUG/RUN versi publik

### I2b. `feat(landing): landing page` [P0]
Next.js terpisah di `frontend/landing` (`@beagly/landing`), statis, tanpa wallet dan tanpa panggilan backend.
- [ ] Hero + tombol "Play now" ke app, cara main satu ronde, kenapa adil (jawaban dikunci di Solana), video demo, atribusi
- [ ] Semua angka/screenshot dari app atau respons API asli; tidak ada statistik karangan
- [ ] Lighthouse mobile ≥ 90 (performa dan aksesibilitas), OG image untuk share

### I3. `feat(app): swipe card feed` [P0]
- [ ] Kartu tersamar ("Token #4821"): chart 24 jam pertama, angka kartu, launchpad
- [ ] Swipe kiri RUG, kanan RUN, plus tombol untuk aksesibilitas
- [ ] Ketuk angka untuk melihat sumbernya; nilai tidak diketahui = "—"
- [ ] Atribusi `ATTRIBUTION` di layar; sebelum reveal tidak ada link ke halaman token
- [ ] Bisa jalan dengan mock dari S1 sebelum backend siap

### I4. `feat(app): reveal and lesson cards` [P0]
- [ ] Chart time-lapse hari 1 sampai 30, nama asli muncul, banner benar/salah
- [ ] Kartu "Kenapa ini RUG/RUN" atau "Clue yang kamu lewatkan", lalu tombol "Latihan token serupa"
- [ ] Transisi ukuran dan layout mulus, menghormati `prefers-reduced-motion`

### I5. `feat(app): Verified on Solana panel` [P0]
- [ ] Ambil `CandidateSet.merkle_root` dan ronde dari devnet (`@beagly/client`)
- [ ] Hitung ulang leaf dan root di browser (`@beagly/shared`), tampilkan cocok/tidak + link Explorer (publish, draw)
- [ ] Bahasa awam: "jawaban ini dikunci di Solana sebelum kamu melihat kartunya"

### I6. `feat(app): wallet, Ranked and Arena` [P1]
- [ ] Wallet Standard via `@solana/kit-plugin-wallet` + `@solana/react`, hanya dimuat di rute Ranked/Arena
- [ ] Submit tebakan lewat co-sign sponsor (pemain tidak butuh SOL)
- [ ] Arena: saldo poin, stake poin, countdown close, hasil settle, payout/refund poin, link Explorer

### I7. `feat(app): Detective UI` [P1]
- [ ] Poin red/green flag, setiap angka bisa diketuk ke sumbernya, batas pemakaian terlihat

### I8. `feat(app): progress, leaderboard, Daily Challenge, share` [P2]
- [ ] Streak, akurasi, poin; leaderboard; Daily Challenge 5 kartu
- [ ] Share ke X dengan OG image kartu (tanpa membocorkan jawaban Daily yang masih terbuka)

### I9. `test(app): newcomer usability pass` [P1]
- [ ] Minta 2–3 orang yang baru di crypto main tanpa bantuan; catat di mana mereka bingung lalu perbaiki
- [ ] Cek aksesibilitas (kontras, ukuran target sentuh, keyboard)

### I10. `chore(frontend): deploy, screenshots and demo video` [P0, terakhir]
- [ ] Dua project Vercel (root `frontend/app` dan `frontend/landing`): production dari `main`, preview deploy per PR
- [ ] 2–4 screenshot/GIF untuk README
- [ ] Video ≤ 3 menit: John kena rug, lalu berlatih di app, satu ronde penuh, panel verifikasi Solana, atribusi CoinGecko

---

## Urutan dan ketergantungan

```
S1 ─┬─> D7 ─> I3 ─> I4
    └─> I3 (mock)
A0 ─> semua PR
A2 ─> A3 ─> A4 ─> A5 ─> A6
A2 ─> A7 ─> D6, D8, I5, I6
D1 ─> D2 ─> D3 ─> D4 ─> D6 ─> D8
A10 hanya bisa melonggarkan kebijakan; tidak memblokir apa pun
A8 ─> D8, D9, I5, I6
```
