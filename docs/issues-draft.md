# Draft issue Beagly

> Draft untuk di-review Axel, revisi 12 Des 2026. **Belum ada issue yang dibuat di GitHub.**
> Dasar: `docs/README.md`, `docs/research/*`, `docs/design/game-modes.md`. P0/P1/P2 adalah **urutan pengerjaan, bukan
> daftar potong**. Targetnya versi lengkap.
> Judul issue dalam bahasa Inggris (repo publik); isi boleh Indonesia.
> **Issue ini bukan final.** Axel, Dimas, dan Izhar boleh memberi masukan, mengubah, atau menambah issue kapan saja:
> tulis di komentar issue atau utas Human API `beagly:planning`, lalu issue diperbarui. Perubahan besar (pindah pemilik,
> mode baru) disepakati bertiga dulu.
> Alur kerja: 1 branch = 1 PR ke `main` (satu issue, atau beberapa yang sangat terkait), wajib `git pull` sebelum push
> (`docs/team/git-workflow.md`). Kebijakan data CoinGecko: `docs/team/coingecko-policy.md`.
> **Semua kabar dan diskusi wajib lewat Human API** (`docs/team/human-api-workflow.md` §0): mulai issue, buka PR, merge/push
> ke `main`, deploy, terhambat atau minta tolong, perubahan IDL/API, dan masukan rencana.

Kode: **A** = Axel (program, client, data, Detective, submit), **D** = Dimas (database, server API, relayer, deploy),
**I** = Izhar (app, landing, admin page, brand, demo).

Mode game: **Practice** (gratis, tanpa wallet), **Quick** (tUSDC lawan vault house, settle langsung), **Battle Royale**
(room tUSDC antar pemain, sistem gugur, waktu dan aturan room diatur admin). Semua uang adalah tUSDC devnet tanpa
nilai. Rumus dan arsitektur ada di `docs/design/game-modes.md`.

Setiap issue di GitHub diberi bagian penutup yang sama:

```
Kabar wajib lewat Human API (docs/team/human-api-workflow.md §0):
- [ ] Mulai: kabari di utas issue ini (branch yang dipakai)
- [ ] PR dibuka: kirim `review` ke reviewer di utas PR
- [ ] Merge ke main: kirim `done` di beaglyxyz/beagly:main
Masukan dan tambahan untuk issue ini dipersilakan di komentar atau utas beaglyxyz/beagly:planning.
```

---

## Bersama (dikerjakan pertama)

### S1. `docs: API contract between backend and frontend` (D + I, review A) [P0]
Tulis bentuk respons untuk kartu (tanpa identitas), reveal (seri time-lapse, nama asli, outcome, proof), Detective,
saldo dan session, room Battle Royale, admin, progres, dan leaderboard. Tipenya di `@beagly/shared`.
- [ ] Tipe di `packages/shared/src/api.ts`, disetujui di utas `beagly:api-contract`
- [ ] Setiap angka kartu membawa `source` (endpoint + waktu), dan nilai tidak diketahui = `null`
- [ ] Mock data dari `docs/research/data/sample-pools.json` agar frontend bisa jalan sebelum backend siap

---

## Axel

### A0. `chore: CI and branch rules` [P0]
Scaffold sudah di `main`, App Human API terpasang, tim Human API dibuat.
- [ ] Lindungi `main`: wajib PR (kalau plan org tidak mendukung untuk repo privat, aturan dijaga manual)
- [ ] CI: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `anchor build`, dan cek drift client (`idl:sync` lalu `git diff --exit-code`)
- [ ] Secret scanning: tidak ada `.env`, keypair, atau key di riwayat

### A1. `chore(contract): settle the Anchor toolchain` [P0]
Terbukti 12 Des: CLI 1.0.2 + crate 1.2.2 + platform-tools v1.52 + LiteSVM 0.10 lulus build dan tes.
- [ ] Putuskan: tetap di kombinasi itu, atau naikkan semua (CLI 1.2.2, Rust ≥ 1.97, LiteSVM 0.18) dan buktikan dengan tes
- [ ] Upgrade Surfpool CLI (1.0.0 → ≥ 1.5); catat hasil di `contract/CLAUDE.md`

### A2. `feat(contract): config, admins, card sets and Merkle commitment` [P0]
- [ ] `init_config`: authority, relayer, mint tUSDC, house edge, fee, batas stake
- [ ] Daftar **admin wallet** di `Config` (tambah/hapus hanya oleh authority); admin boleh mengubah parameter game
- [ ] `publish_card_set`: `merkle_root`, `kind` (Practice / Quick / Royale), `p_RUG`, jumlah leaf, bitmap `used`
- [ ] `pause` per mode untuk keadaan darurat
- [ ] `hashing.rs` dengan golden vector yang sama dengan `packages/shared/src/hash.test.ts`
- [ ] Tes LiteSVM: wallet bukan admin ditolak di semua instruksi admin

### A3. `feat(contract): deposit, withdraw and session keys` [P0]
- [ ] `PlayerAccount { balance, session_key, session_expiry, session_limit, session_spent }`
- [ ] `deposit` + `set_session` dalam satu transaksi (satu tanda tangan wallet); `withdraw` hanya oleh wallet utama
- [ ] Session key hanya bisa memasang prediksi dari saldo internal, dalam batas dan masa berlakunya
- [ ] Tes: session kedaluwarsa ditolak, lewat batas ditolak, session key tidak bisa withdraw

### A4. `feat(contract): Quick mode against the house vault` [P0]
- [ ] `HouseVault` (ATA tUSDC milik PDA, `reserved`, statistik PnL) dan `fund_house` (admin)
- [ ] `quick_deal`: undi K kartu dari SlotHashes, tandai `used` (setiap kartu Quick keluar sekali secara global)
- [ ] `quick_predict` + `reveal_card` (Merkle proof) + settle dalam satu transaksi; multiplier `(1 − h) / p_s`
- [ ] Batas stake ≤ 1% vault bebas; `claim_timeout` kalau reveal tidak datang dalam T menit
- [ ] Tes: tebakan asal ber-EV −h, vault tidak bisa membayar lebih dari batas, kartu tidak pernah keluar dua kali

### A5. `feat(contract): Battle Royale rooms` [P0]
Waktu dan aturan room diatur admin, bukan pemain.
- [ ] `RoyaleSettings` (admin): `pick_time`, `rounds_max`, entry yang diizinkan, `max_players`, fee, jendela pendaftaran
- [ ] `schedule_room` (admin): room terjadwal dengan waktu mulai; pemain hanya bisa `join_room` sebelum mulai
- [ ] Room privat dengan kode (dibuat pemain atau admin) tetap memakai `RoyaleSettings`; `join_room` butuh co-sign backend setelah kode dicek
- [ ] Per putaran: undi kartu, commit tebakan tersegel, reveal tebakan, reveal kartu, eliminasi
- [ ] Semua salah = putaran batal; batas putaran tercapai = pot dibagi rata ke yang tersisa; fee `f`
- [ ] `cancel_room` (kurang dari 2 pemain saat mulai, atau macet melewati deadline) mengembalikan entry
- [ ] Tes semua kasus: menang tunggal, semua benar sampai akhir, semua salah, pemain tidak swipe, room batal

### A6. `feat(contract): Practice commitment and verification` [P0]
- [ ] `reveal_card` publik untuk set Practice (kartu boleh dipakai ulang), tanpa uang
- [ ] Tidak ada outcome yang terbaca atau di-emit sebelum waktunya (tes)
- [ ] Ukur CU reveal (depth 14 untuk ~10k kartu)

### A7. `feat(client): Codama client and helpers` [P0]
- [ ] `idl:sync` setelah tiap perubahan program; client di-commit
- [ ] Helper PDA dan session key yang tidak diturunkan Codama
- [ ] Umumkan perubahan IDL di utas `beagly:idl`

### A8. `chore(contract): devnet deploy and init script` [P0]
- [ ] Keypair program dan deployer di luar repo (`~/.config/beagly/`), dicadangkan
- [ ] Mint tUSDC, faucet, pendanaan vault house, daftar admin awal
- [ ] Deploy, publish set kartu; tx dan program ID dicatat di PR
- [ ] Checklist keamanan skill `solana-dev`; smoke test satu Quick dan satu room Battle Royale

### A9. `feat(data): CoinGecko client with rate limit` [P0]
- [ ] Batas ≤ 400 RPM dengan antrian, retry 429/5xx, pencatatan call per tugas
- [ ] Key hanya lewat `backend/src/env.ts`; tes bahwa key tidak pernah muncul di log atau respons
- [ ] Job refresh harian (≤ 24 jam) untuk kartu di set aktif

### A10. `feat(data): historical card pipeline` [P0]
- [ ] Discovery megafilter per venue dengan jendela umur sempit. **Buktikan dulu kedalaman paging** (target ~10k kartu untuk Quick)
- [ ] OHLCV `hour` untuk kartu, reveal, dan outcome; gabungkan seri pool migrasi pump.fun
- [ ] Fitur 24 jam pertama dari `trades/range`: buy/sell, wallet unik, porsi sell, jam aktif
- [ ] `liquidity_events` untuk PumpSwap/DAMM v2

### A11. `feat(data): RUG/RUN rule and card signal check` [P0]
- [ ] R7 v1 (30 hari) dan R6 (7 hari) seperti `dataset-feasibility.md` §5, dengan tes dari `sample-pools.json`
- [ ] **Ukur kekuatan sinyal kartu**: fitur mana yang membedakan RUG dan RUN. Laporkan sebelum kartu dikunci
- [ ] Putuskan horizon (keputusan #1 di `docs/README.md`)

### A12. `feat(data): live recorder for real 24h snapshots` [P1]
- [ ] WebSocket `OnchainNewToken`; di umur 24 jam ambil token info, `top_holders`, `trades/range`
- [ ] Settle di 7 lalu 30 hari; kartu Live "menunggu hasil" sampai settle

### A13. `feat(data): card sets and commitment` [P0]
- [ ] Set Practice, Quick, dan Royale terpisah; deck 50:50 dengan aturan R6v1 (7 hari, lihat `research/horizon-study.md`), rata per venue dan minggu
- [ ] Salt per leaf dari HMAC `SALT_MASTER_KEY`; Merkle tree memakai `@beagly/shared`; publish lewat `@beagly/client`

### A14. `feat(data): Detective hints without an LLM` [P1]
- [ ] Clue berbasis aturan + statistik dataset: "dari N kartu lama dengan porsi sell > 70% di 24 jam pertama, X% jadi RUG"
- [ ] Statistik dihitung **tanpa kartu yang sedang dimainkan** dan hanya dari kartu yang sudah di-reveal (tidak bocor)
- [ ] Setiap angka punya sumber; template kalimat bahasa awam, ID dan EN
- [ ] Opsional nanti: model sederhana yang bisa dijelaskan (regresi logistik/pohon keputusan), tetap tanpa LLM

### A15. `docs: written answers from CoinGecko` [P0, segera]
- [ ] Kirim pesan di `docs/team/coingecko-policy.md` §4 (penyimpanan, label turunan, kelayakan negara)
- [ ] Simpan jawabannya di `docs/research/hackathon-rules-attribution.md`
- [ ] Permohonan lanjutan akses data setelah hackathon (purge ditunda sampai aba-aba Axel)

### A16. `feat: Daily Challenge Blink` [P2] (dengan Dimas)
- [ ] `GET/POST /api/actions/daily` sesuai spec Actions; buktikan unfurl di X, atau fallback link share dengan OG image

### A17. `docs: README and submission` [P0, terakhir]
- [ ] README: setup, "How CoinGecko API is used", "How Solana is used", aturan RUG/RUN publik, rumus mode, screenshot, AI usage
- [ ] Atribusi di setiap layar dicek; build in public di X; submit di Superteam Earn

---

## Dimas

### D1. `feat(backend): database schema and migrations` [P0]
- [ ] Postgres terkelola (pilih host) dengan enkripsi at rest: `tokens`, `snapshots` (setiap field menyimpan sumber),
      `outcomes` (`rule_version`), `card_sets`, `deals`, `rooms`, `players`, `admin_log`, `leaderboard`
- [ ] Data CoinGecko di tabel terpisah dengan penanda sumber (purge bisa dilakukan nanti, tapi tidak dibuat sekarang)

### D2. `feat(backend): card and reveal API without leaks` [P0]
- [ ] Kartu: tanpa nama, ticker, alamat, tanggal, atau nilai saat ini; ID kartu tidak bisa dipetakan ke token
- [ ] Hanya menyajikan kartu yang sudah di-deal onchain untuk pemain itu (Quick) atau putaran aktif (Royale)
- [ ] Tes yang gagal kalau ada field terlarang; reveal berisi seri hari 1–30, nama asli, outcome, Merkle proof
- [ ] Load test lokal endpoint kartu

### D3. `feat(backend): relayer and sponsor` [P0]
- [ ] Terima transaksi prediksi yang ditandatangani session key, tambahkan `reveal_card` + proof, tanda tangani sebagai fee payer
- [ ] Validasi ketat (program, instruksi, akun) sebelum menandatangani; batas per pemain
- [ ] Load test: N pemain swipe paralel (vault house dan `CardSet` adalah hot account)

### D4. `feat(backend): Battle Royale room service` [P0]
- [ ] Jadwal room dari `RoyaleSettings`, kode privat (dicek lalu co-sign `join_room`), daftar room, lobby realtime (WebSocket/SSE)
- [ ] Worker putaran: undi, tutup waktu tebak, reveal, eliminasi, settle; idempoten dan dicatat
- [ ] Tes integrasi dengan `@solana/surfpool` embedded

### D5. `feat(backend): admin API` [P0]
- [ ] Login admin dengan tanda tangan wallet (Sign In With Solana); wallet harus ada di daftar admin onchain
- [ ] Endpoint baca: PnL vault, room aktif dan terjadwal, set kartu (sisa kartu Quick), pemain, log admin
- [ ] Aksi yang mengubah onchain dikirim sebagai transaksi yang ditandatangani wallet admin di browser; backend hanya menyiapkan dan mencatat

### D6. `feat(backend): progress and leaderboard` [P1]
- [ ] Poin, streak, akurasi, PnL tUSDC; leaderboard harian dan total (dari data onchain)

### D7. `chore: deploy backend, app and landing` [P0]
- [ ] Backend + database production dari `main`; health check `/v1/health/coingecko`; secret di platform
- [ ] Dua project Vercel (root `frontend/app` dan `frontend/landing`), preview deploy per PR
- [ ] Worker dan relayer jalan terus (bukan serverless yang tidur)

---

## Izhar

### I1. `design: product name, brand and design system` [P0]
- [ ] Nama final, logo, warna, tipografi; nada bahasa untuk pemula

### I2. `feat(app): app shell and onboarding` [P0]
- [ ] Mobile-first; Practice langsung tanpa wallet sebagai pintu masuk
- [ ] Penjelasan singkat aturan main, aturan RUG/RUN publik, dan bahwa tUSDC tidak bernilai

### I3. `feat(landing): landing page` [P0]
- [ ] Hero + "Play now", cara main, kenapa adil (jawaban dikunci di Solana), video demo, atribusi
- [ ] Semua angka/screenshot dari app asli; Lighthouse mobile ≥ 90; OG image

### I4. `feat(app): vertical swipe feed` [P0]
- [ ] Feed vertikal ala TikTok: scroll ke kartu berikutnya, swipe kiri RUG, kanan RUN, plus tombol untuk aksesibilitas
- [ ] Kartu tersamar ("Token #4821"): chart 24 jam pertama, angka kartu, launchpad; angka bisa diketuk ke sumbernya
- [ ] Atribusi di layar; sebelum reveal tidak ada link ke halaman token; jalan dengan mock dari S1

### I5. `feat(app): reveal and lesson cards` [P0]
- [ ] Chart time-lapse hari 1 sampai 30, nama asli, banner benar/salah, untung/rugi tUSDC
- [ ] Kartu "clue yang kamu lewatkan" dari Detective; transisi mulus, hormati `prefers-reduced-motion`

### I6. `feat(app): wallet, deposit and Quick mode` [P0]
- [ ] Wallet Standard via `@solana/kit-plugin-wallet` + `@solana/react`; faucet tUSDC
- [ ] Deposit + session key dalam satu tanda tangan; saldo selalu terlihat; withdraw
- [ ] Stake sudah ditentukan per kartu (admin); swipe langsung jadi prediksi tanpa popup; scroll = skip tanpa biaya

### I7. `feat(app): Battle Royale rooms` [P0]
- [ ] Jadwal room publik (hitung mundur ke mulai), gabung lewat kode untuk room privat, lobby
- [ ] Hitung mundur tiap putaran (dari `pick_time`), siapa yang gugur, siapa yang tersisa, pot, hasil akhir dengan link Explorer

### I8. `feat(app): admin page` [P0]
- [ ] Rute `/admin`, hanya terbuka untuk wallet yang ada di daftar admin onchain (cek ulang di backend, bukan cuma di UI)
- [ ] Atur `RoyaleSettings` (waktu tebak, jumlah putaran, entry, jumlah pemain, fee) dan jadwalkan room
- [ ] Atur house edge dan batas stake Quick, isi vault, pause per mode
- [ ] Pantau: PnL vault, room aktif, sisa kartu Quick, log perubahan admin
- [ ] Setiap perubahan ditandatangani wallet admin dan ditampilkan dengan link Explorer

### I9. `feat(app): Verified on Solana panel` [P0]
- [ ] Ambil root dan transaksi dari devnet, hitung ulang leaf dan root di browser, tampilkan cocok/tidak + link Explorer

### I10. `feat(app): progress, leaderboard, Daily Challenge, share` [P2]
- [ ] Streak, akurasi, PnL; leaderboard; share ke X dengan OG image tanpa membocorkan jawaban yang masih terbuka

### I11. `test(app): newcomer usability pass` [P1]
- [ ] 2–3 orang yang baru di crypto main tanpa bantuan; perbaiki titik bingung; cek aksesibilitas

### I12. `chore: screenshots and demo video` [P0, terakhir]
- [ ] 2–4 screenshot/GIF untuk README; video ≤ 3 menit: kena rug → latihan → Quick → Battle Royale → panel verifikasi → atribusi

---

## Urutan dan ketergantungan

```
S1 ─> D2 ─> I4 ─> I5
S1 ─> I4 (mock)
A2 ─> A3 ─> A4 ─> A5
A2 ─> A7 ─> D3, D4, D5, I6, I7, I8, I9
A9 ─> A10 ─> A11 ─> A13 ─> A4/A5 (set kartu)
A11 ─> A14
D1 ─> D2, D4, D5, D6
A8 ─> D3, D4, I6, I7, I8, I9
```
