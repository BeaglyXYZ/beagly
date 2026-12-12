# Beagly: indeks riset dan keputusan

> Disusun 12 Des 2026 dari 6 riset paralel. Semua angka berasal dari panggilan API dan halaman yang
> dibaca di sesi itu. Yang belum terbukti ditulis sebagai belum terbukti.
> Status: **usulan untuk tim**, bukan keputusan final. Yang butuh keputusan ada di bagian 4.

## 1. Dokumen

| File | Isi |
| --- | --- |
| `research/coingecko-onchain-market.md` | Endpoint pool, megafilter, OHLCV, trades, liquidity events, dex/launchpad |
| `research/coingecko-token-holders-wallet.md` | Token info/security, holders, top traders, wallet, insights, WebSocket |
| `research/dataset-feasibility.md` | Uji 340 pool nyata, kalibrasi RUG/RUN, sampling, kuota |
| `research/hackathon-rules-attribution.md` | Aturan hackathon, checklist submit, atribusi, API Terms, Builder Kit, kompetitor |
| `research/solana-design.md` | Desain program Anchor, hash, randomness, testing, client, monorepo, env |
| `team/human-api-workflow.md` | Cara tim berkomunikasi lewat Human API |
| `issues-draft.md` | Draft issue untuk Axel, Dimas, Izhar |
| `submission-checklist.md` | Syarat submit dari listing, dipetakan ke repo; draft post X (belum diposting) |
| `research/data/`, `research/samples/`, `research/scripts/`, `research/prototype/` | Dataset sampel, respons mentah, skrip, prototipe program |

## 2. Asumsi brief yang ternyata salah

| Brief | Kenyataan (data) | Perubahan |
| --- | --- | --- |
| RUG jika likuiditas pool < $1.000 di T0+30d | CoinGecko **tidak punya histori likuiditas**. `reserve_in_usd` cuma nilai sekarang. Bonding curve pump.fun yang mati masih menunjukkan $1,3k–2,3k. Tanpa syarat ini, label sama untuk 322 dari 323 pool | Aturan R7: harga < 10% harga kartu ATAU volume harian < $100 tiap hari di 7 hari terakhir |
| Top 10 holder dan mint authority tampil di kartu | Hanya snapshot hari ini. `holders_chart` cuma jumlah holder, mingguan, beta. Mint/freeze di T0+24h tidak bisa direkonstruksi dari CoinGecko | Untuk token lama: kartu dari OHLCV + trade 24 jam pertama + liquidity events. Holder/authority asli hanya dari rekaman sendiri (jalan B) |
| Simpan data token selesai sekali saja di DB | API Terms: penyimpanan "discouraged", cache wajib di-refresh ≤ 24 jam, dienkripsi, dihapus bila akses berhenti. Ada juga larangan "deriving" | Tanya CoinGecko dulu sebelum membangun store permanen |
| Arena USDC sebagai fitur P1 | API Terms melarang memakai API "for or to promote gambling" | Diputuskan Axel: Beagly adalah game prediksi; mode Quick dan Battle Royale dengan tUSDC devnet (`docs/design/game-modes.md`) |
| Komitmen `hash(hasil + salt + round_id)` per ronde | Operator tetap bisa memilih token yang menguntungkan | Merkle root seluruh daftar kandidat dipublikasikan dulu, lalu program sendiri yang mengundi kartu dari `SlotHashes` |
| Coin Insights untuk Detective | Hanya untuk koin yang punya `coin_id`. Token kecil tidak punya, dan yang ada pun menyebut nama token (bocor) | Detective hanya dari angka kartu sendiri |
| Wallet Adapter | Skill Solana 2026 merekomendasikan Wallet Standard via `@solana/kit-plugin-wallet` + `@solana/react` | Ikuti skill |
| Anchor 1.0.2 (CLI terpasang) | Crate 1.0.2 diam-diam resolve ke 1.2.2, dan pin `=1.0.2` gagal build | Pakai 1.2.2 di semua tempat |

## 3. Rekomendasi

1. **Data: jalan D.**
   - **Feed historis sekarang (A):** satu call OHLCV per jam per token sudah cukup untuk kartu, reveal, dan outcome. 95% pool bisa direkonstruksi.
   - **Rekaman sendiri di belakang (B):** WebSocket `OnchainNewToken`, lalu di umur 24 jam diambil holder, security, dan trade. Settle di 7 hari untuk mode Live. Settle 7 hari paling cepat 19 Des; settle 30 hari paling cepat 11 Jan 2027.
2. **Aturan RUG/RUN.** Set kartu memakai R6v1 (7 hari); R7v1 (30 hari) tetap dihitung untuk bagian "yang terjadi setelahnya" di reveal. Aturan dipublikasikan di README dan disimpan bersama `rule_version`.
3. **Sampling.**
   - Venue: PumpSwap, Raydium, Meteora DAMM v2, LaunchLab, DBC.
   - Syarat: volume 24 jam pertama minimal $10k dan aktif minimal 12 jam.
   - Deck 60 RUG : 40 RUN. Daily Challenge 2–4 RUG secara acak.
4. **Risiko terbesar: sinyal kartu lemah.** Kalau kartu hanya berisi OHLCV, peluang rug hampir sama di semua kelompok token (17/24, 17/24, 20/24). Data yang berpotensi menambah sinyal:
   - pola trade 24 jam pertama: jumlah buyer/seller, wallet unik, porsi sell;
   - liquidity events, misalnya LP ditarik dev beberapa menit setelah launch;
   - aktivitas wallet dev di 24 jam pertama.

   Ini harus diukur, bukan diasumsikan.
5. **Solana.** Satu program dengan tiga mode (Practice, Ranked, Arena).
   - Merkle commit atas seluruh daftar kandidat.
   - Undian kartu oleh program dari `SlotHashes`.
   - Reveal dengan proof, tebakan satu transaksi.
   - Fee pemain dibayar backend (sponsor).
   - Panel "Terverifikasi di Solana" untuk juri tanpa wallet.
   - Blink Daily Challenge.
6. **Atribusi.**
   - Teks "On-chain data provided by GeckoTerminal" (link ke geckoterminal.com) dan "Powered by CoinGecko API" (link ke coingecko.com/en/api/).
   - Tampil sekali per layar, dekat data.
   - Sebelum reveal, link tidak boleh ke halaman token.
7. **Hindari kesan "recipe Builder Kit yang diganti tampilan".** Jangan membuat badge keamanan token saat ini, skor Buy/Watch/Avoid, ambang Builder Kit, atau tampilan wallet/PnL.
8. **Kuota.** 1.000 kartu butuh sekitar 5.500–12.150 call. Pipeline harian sekitar 2.000 call per hari. Bermain game tidak memakai call sama sekali. Semua data harus diambil sebelum key Analyst berakhir 31 Des 2026.

## 4. Butuh keputusan tim

| # | Pertanyaan | Usulan | Pemilik |
| --- | --- | --- | --- |
| 1 | Horizon utama 30 hari atau 7 hari | **Diputuskan 12 Des: 7 hari (R6v1), deck 50:50.** Sinyal 7 hari AUC 0,76 vs 30 hari 0,65 (setara tebak RUG). RUN = selamat minggu pertama, bukan "aman". Lihat `research/horizon-study.md` | Axel |
| 2 | Penyimpanan data, label RUG/RUN sebagai "derived data" | **Diputuskan 12 Des:** patuh terms (refresh ≤ 24 jam, enkripsi, skrip purge), lihat `docs/team/coingecko-policy.md`. Pesan ke CoinGecko tetap dikirim (A10) | Axel |
| 3 | Mode game | **Diputuskan 12 Des:** game prediksi RUG/RUN dengan Practice, Quick (lawan vault house), dan Battle Royale (room, sistem gugur, diatur admin), hadiah tUSDC devnet. Lihat `docs/design/game-modes.md` | Axel |
| 4 | Token Arena | Tidak relevan lagi (Arena memakai poin) | — |
| 5 | Nama produk dan branding | — | Izhar |
| 6 | Detective | **Diputuskan 12 Des:** tanpa LLM, aturan + statistik dataset (A14) | Axel |
| 7 | Database dan hosting (Postgres/Supabase, Vercel, worker) | — | Dimas |
| 8 | Apakah Indonesia ada di daftar negara yang dikecualikan CoinGecko | Cek sebelum submit | Axel |

## 5. Belum terbukti (ringkas)

- Kedalaman paging megafilter. Dua riset berbeda hasil: satu bisa sampai halaman 519, satu mendapat halaman 50 kosong.
- Apakah pool berumur 30–60 hari yang tidak muncul di megafilter masih bisa diambil lewat alamatnya.
- Akurasi konsentrasi holder yang dihitung dari trade, dan apakah sinyal kartu cukup kuat.
- Perilaku `SlotHashes` di Surfpool, CU untuk draw dan reveal, wallet menerima transaksi dengan fee payer sponsor, dan unfurl Blink devnet di X.
- `top_holders` belum diuji di pipeline B.
