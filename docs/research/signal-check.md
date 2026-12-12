# Uji sinyal kartu (A11): fitur T0+24h mana yang membedakan RUG dan RUN

Tanggal: 12 Des 2026. Data ditarik 12 Des 2026 12:09–12:56 UTC lewat pipeline `backend/src/data/`
(branch `data/13-card-pipeline`). Semua angka di dokumen ini berasal dari tabel `dataset.*` di
Postgres lokal dan dari keluaran `pnpm --filter @beagly/backend data:signal` di sesi ini.
Yang tidak terlihat di data ditulis "belum terbukti".

## 1. Ringkasan

1. **Fase 1 terkumpul: 1.013 token (1.043 pool) lolos filter kartu** (volume 24 jam pertama ≥ $10k
   dan aktif ≥ 12 jam), dari 4.313 pool yang di-screen. Biaya: **10.936 call** di `dataset.api_calls`
   (10.931 credit; 5 call `408` timeout), termasuk pilot dan ±770 call metode trades lama yang dibuang.
2. **Base rate:** R7 v1 (30 hari) = **65,3% RUG** (661/1.013). R6 v1 (7 hari) = **36,0% RUG** (365/1.013).
   Lebih rendah dari uji kelayakan (75% dan 42% pada n=72), karena sampel kali ini jauh lebih besar dan
   didominasi Sep–Nov.
3. **Horizon 30 hari (R7): sinyal kartu lemah.** Model terbaik (logistic L2, semua fitur + venue) punya
   **CV AUC 0,651** (min–maks 0,642–0,662) dan akurasi **65,5%**, sama dengan menebak RUG terus (65,3%).
   Fitur bisa *mengurutkan* kartu dari yang paling mungkin RUG, tapi tidak cukup untuk mengalahkan base
   rate kalau harus menjawab RUG/RUN.
4. **Horizon 7 hari (R6): sinyal jelas.** CV AUC **0,764** (logistic, semua fitur + venue) dan akurasi
   **74,8%** vs 64,0% base rate. Pohon keputusan kedalaman 3 hanya dari fitur OHLCV: AUC 0,747, akurasi
   75,2%. Uji waktu (latih minggu sebelum 28 Sep, uji sesudahnya): AUC 0,706–0,770.
5. **Fitur terkuat** (AUC satu fitur, R7 / R6): porsi volume 6 jam terakhir (0,387 / 0,304), jam aktif
   (0,420 / 0,322), perubahan harga 24 jam (0,429 / 0,342), drawdown dari puncak (0,398 / 0,357),
   porsi volume 6 jam pertama (0,569 / 0,648), porsi sell (0,585 / 0,626), median ukuran trade
   (0,418 / 0,367). AUC < 0,5 artinya nilai besar → lebih sedikit RUG.
6. **Yang tidak membedakan:** volume 24 jam (AUC 0,522 / 0,474), LP remove di 24 jam pertama
   (0,490 / 0,477), dan apakah semua trade 24 jam terambil (0,481 / 0,478).

Implikasi untuk keputusan #1 di `docs/README.md` (horizon): data ini mendukung 7 hari sebagai horizon
yang bisa dipelajari pemain dari kartu. Pada 30 hari, sebagian besar hasil ditentukan oleh apa yang
terjadi setelah hari pertama. Keputusan tetap di Dimas + Axel.

## 2. Data dan cara pengumpulan

| Langkah | Endpoint | Call |
| --- | --- | --- |
| Discovery | `GET /onchain/pools/megafilter` (hanya `dexes` + jendela umur, `sort=pool_created_at_desc`) | 640 |
| Screening | `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=T0+31d&limit=1000` | 4.319 |
| Migrasi launchpad | `GET /onchain/networks/solana/tokens/{token}/info` (hanya `launchpad_details`) | 300 |
| Trade 24 jam pertama | `GET .../pools/{pool}/trades/range` | 4.943 |
| LP remove | `GET .../pools/{pool}/liquidity_events?kind=remove` (PumpSwap, DAMM v2) | 734 |
| **Total** | | **10.936** |

- Pool berumur 31–180 hari (T0 15 Jun–11 Nov 2026), venue PumpSwap, Raydium, Raydium LaunchLab,
  Meteora DAMM v2, Meteora DBC. Base token mayor (SOL, stable, LST) dan token dengan
  `coingecko_coin_id` dibuang di discovery.
- **Kepadatan berbeda per bulan.** Pilot (1 jendela 6 jam per minggu): pool PumpSwap dari Okt–Nov lolos
  filter ±75%, dari Jun–Agu ±5% (kebanyakan hanya 1–2 candle jam dengan volume besar lalu mati).
  Karena itu `data:collect` memberi target per minggu (PumpSwap 45, Raydium 25 token) dengan batas
  jendela per minggu (16 dan 10). LaunchLab, DBC, dan DAMM v2 hanya muncul sedikit di jendela 6 jam,
  jadi memakai jendela 168 jam sampai 3 halaman.
- **Trade** diambil sebagai 4 irisan 6 jam × ≤ 300 trade terbaru per irisan (4 call/kartu). Uji awal
  dengan paging penuh (maks 10 halaman) pada 92 pool: 64 kena batas (> 3.000 trade dalam 24 jam), rata-rata
  8 call/kartu, dan hanya mencakup jam-jam terakhir. Hasil akhir: 74 dari 1.043 pool lengkap; 969
  sisanya sampel (rata-rata 762 trade), jadi jumlah trade dan wallet unik adalah batas bawah.
- **LP remove** hanya PumpSwap/DAMM v2: 718 pool, semuanya paging sampai T0. 127 pool punya remove di
  24 jam pertama; 188 pool punya remove antara T0 dan T0+30d.

Pool lolos per venue (screened → punya harga kartu → lolos):

| Venue | Screened | Harga kartu | Lolos | Token unik | RUG R7 | RUN R7 | RUG R6 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PumpSwap | 2.003 | 1.965 | 509 | 509 | 355 (69,7%) | 154 | 227 (44,6%) |
| Raydium | 931 | 919 | 226 | 207 | 131 (63,3%) | 76 | 65 (31,4%) |
| Meteora DAMM v2 | 921 | 819 | 209 | 198 | 107 (54,0%) | 91 | 39 (19,7%) |
| Meteora DBC | 314 | 282 | 66 | 66 | 49 (74,2%) | 17 | 23 (34,8%) |
| Raydium LaunchLab | 144 | 131 | 33 | 33 | 19 (57,6%) | 14 | 11 (33,3%) |
| **Total** | **4.313** | **4.116** | **1.043** | **1.013** | **661 (65,3%)** | **352** | **365 (36,0%)** |

Per bulan peluncuran (R7 / R6 % RUG): Jun 33 token (66,7 / 45,5), Jul 44 (52,3 / 27,3),
Agu 65 (58,5 / 32,3), Sep 359 (61,3 / 32,6), Okt 370 (69,7 / 37,0), Nov 142 (70,4 / 44,4).

Kenapa RUG pada R7 (1.043 pool): harga < 10% saja 114, volume mati saja 462, keduanya 99. Median
`p30/p0` pool RUG = 0,41: pool mati berhenti diperdagangkan dan harganya membeku, sama seperti temuan
uji kelayakan.

## 3. Metode

- Unit analisis: satu kartu per token (pool paling awal), hanya kartu yang lolos filter.
- Fitur (semua dari [T0, T0+24h), tidak ada nilai "hari ini"):
  - **OHLCV** (candle yang mulai di [floor_jam(T0), T0+24h)): log volume, jam aktif, perubahan harga
    (close kartu / open pertama), drawdown dari high, log run-up maksimum, volatilitas log-return per jam,
    porsi volume 6 jam pertama/terakhir, porsi volume jam tersibuk, jam sejak trade terakhir.
  - **Trade (sampel 4 irisan)**: porsi sell (jumlah dan volume), log wallet unik dalam sampel, trade per
    wallet, log median ukuran trade, porsi volume 5 wallet teratas, flag "semua trade terambil".
  - **LP**: jumlah remove di 24 jam pertama (PumpSwap/DAMM v2 saja; 707 dari 1.013 token).
  - Venue sebagai one-hot.
- Nilai kosong diisi median data latih, lalu distandarkan dengan rata-rata/simpangan data latih.
- Model: logistic regression L2 (gradient descent) dan pohon keputusan Gini kedalaman 3 (min 20 per daun).
  Ditulis di TypeScript (`backend/src/data/signal.ts`), tanpa library ML.
- Validasi: 5-fold stratified CV × 5 pengulangan (seed tetap), dan uji waktu: latih pada 70% minggu
  peluncuran awal (< 28 Sep 2026, n=392), uji pada minggu sesudahnya (n=621).
- Akurasi memakai ambang 0,5 pada probabilitas model; pembanding = akurasi menebak kelas mayoritas.

## 4. Hasil

### 4.1 Model

| Model | Fitur | R7 CV AUC | R7 akurasi (base 65,3%) | R6 CV AUC | R6 akurasi (base 64,0%) |
| --- | --- | --- | --- | --- | --- |
| logistic L2 | venue saja | 0,557 | 65,3% | 0,595 | 64,0% |
| logistic L2 | fitur OHLCV | 0,618 | 65,5% | 0,714 | 71,8% |
| logistic L2 | semua fitur, tanpa venue | 0,642 | 63,8% | 0,747 | 73,2% |
| logistic L2 | semua fitur + venue | **0,651** | 65,5% | **0,764** | 74,8% |
| pohon kedalaman 3 | fitur OHLCV | 0,645 | 65,2% | 0,747 | **75,2%** |
| pohon kedalaman 3 | semua fitur + venue | 0,634 | 65,2% | 0,741 | 74,6% |

Uji waktu (AUC pada minggu ≥ 28 Sep): R7 0,623–0,647; R6 0,706–0,770 (pohon 0,770). Angkanya mirip CV,
jadi hasil CV bukan sekadar efek minggu yang sama di data latih dan uji.

### 4.2 Fitur satu per satu (RUG % per kuintil, dari nilai kecil ke besar)

| Fitur | R7 AUC | R7 Q1 → Q5 | R6 AUC | R6 Q1 → Q5 |
| --- | --- | --- | --- | --- |
| porsi volume 6 jam terakhir | 0,387 | 88,1 / 64,5 / 55,0 / 56,2 / 62,6 | 0,304 | 74,3 / 39,9 / 15,8 / 18,7 / 31,5 |
| drawdown dari high | 0,398 | 81,7 / 71,9 / 55,9 / 57,1 / 59,6 | 0,357 | 59,4 / 47,8 / 18,3 / 23,6 / 31,0 |
| jam aktif | 0,420 | 78,2 / 68,5 / 54,0 / 61,1 / 64,5 | 0,322 | 66,3 / 39,4 / 24,8 / 20,7 / 29,1 |
| perubahan harga 24 jam | 0,429 | 84,7 / 67,0 / 42,6 / 67,5 / 64,5 | 0,342 | 75,7 / 32,0 / 10,9 / 29,6 / 32,0 |
| median ukuran trade (log) | 0,418 | 80,7 / 65,0 / 61,9 / 57,1 / 61,6 | 0,367 | 58,9 / 39,9 / 29,7 / 22,2 / 29,6 |
| trade per wallet | 0,428 | 79,7 / 63,5 / 61,9 / 61,1 / 60,1 | 0,357 | 62,4 / 37,4 / 25,2 / 25,1 / 30,0 |
| porsi sell (jumlah) | 0,585 | 60,4 / 58,6 / 60,4 / 67,0 / 79,8 | 0,626 | 33,7 / 25,6 / 21,8 / 33,0 / 66,0 |
| porsi volume 6 jam pertama | 0,569 | 66,3 / 62,6 / 49,5 / 62,6 / 85,2 | 0,648 | 33,7 / 23,2 / 18,8 / 35,0 / 69,5 |
| porsi volume jam tersibuk | 0,541 | 66,8 / 58,1 / 64,4 / 63,5 / 73,4 | 0,630 | 26,7 / 27,1 / 31,7 / 37,4 / 57,1 |
| volatilitas per jam | 0,555 | 64,4 / 61,1 / 59,9 / 60,1 / 80,8 | 0,527 | 46,0 / 26,6 / 29,2 / 24,1 / 54,2 |
| log volume 24 jam | 0,522 | 62,9 / 66,0 / 66,8 / 62,6 / 68,0 | 0,474 | 35,1 / 42,9 / 37,6 / 31,5 / 33,0 |
| LP remove 24 jam | 0,490 | (707 token; 127 pool punya remove) | 0,477 | |

Batas kuintil: porsi volume 6 jam terakhir Q1 = 0–0,001 (praktis tidak ada trade di 6 jam terakhir);
perubahan harga Q1 = −100% s/d −93%, Q3 = −79% s/d −11%; jam aktif Q1 = 12–20 jam.

Pola yang bisa dibaca pemain (dan jadi bahan Detective):
- **Token yang sudah sepi di akhir hari pertama** (hampir tidak ada volume di 6 jam terakhir, jam aktif
  12–20) paling sering RUG: 88% (30 hari) dan 74% (7 hari).
- **Harga yang sudah jatuh > 93% dari pembukaan** dalam 24 jam: 85% RUG (30 hari).
- **Penurunan sedang (−79% s/d −11%) adalah kelompok paling aman**: 42,6% RUG (30 hari), 10,9% (7 hari).
- **Volume yang menumpuk di 6 jam pertama** (≥ 99% volume hari itu) dan **porsi sell > 59%**: 85% dan 80%
  RUG (30 hari).
- Pohon R6: harga tidak jatuh > 92%, aktif > 19 jam, dan porsi volume sell > 0,448 → 18% RUG (n=624).

## 5. Keterbatasan (baca sebelum memakai angka di atas)

- **Sampel bukan populasi.** Megafilter hanya mengindeks sebagian pool lama (kriteria belum terbukti).
  Target dan batas per minggu membuat 871 dari 1.013 token berasal dari Sep–Nov. Rasio RUG dan kekuatan
  sinyal di bulan lain belum terbukti.
- **Trade adalah sampel**, bukan seluruh trade 24 jam, untuk 969 dari 1.043 pool. Jumlah wallet unik dan
  jumlah trade adalah batas bawah.
- **Candle terakhir kartu** dimulai sebelum T0+24h tetapi bisa ditutup sampai 59 menit sesudahnya
  (definisi `p0` di dataset-feasibility.md §5). Efeknya pada label belum diukur.
- **Koefisien logistic tidak boleh dibaca sebagai sebab.** Contoh: log volume 24 jam berkoefisien +0,225
  (R7) padahal AUC satu fiturnya 0,522; itu efek korelasi dengan fitur lain.
- Akurasi R7 tidak lebih baik dari base rate. **Apakah pemain manusia bisa mengalahkan base rate dari
  kartu ini belum terbukti** (perlu playtest).
- Hasil R6 di sini dihitung dari pool historis, bukan dari mode Live (rekaman snapshot sendiri).
- Fitur holder, top 10, dan mint/freeze authority tidak ada (hanya nilai hari ini di CoinGecko), jadi
  tidak diuji.

## 6. Cara mengulang

```sh
export BEAGLY_ENV_FILE=/path/to/backend/.env   # key + DATABASE_URL + SALT_MASTER_KEY
pnpm --filter @beagly/backend data:collect --target 1000   # idempoten, lanjut dari yang tersimpan
pnpm --filter @beagly/backend data:stats
pnpm --filter @beagly/backend data:signal --out /tmp/signal.json
```

`data:signal` tidak memakai call API. Laporan mentah lengkap (tabel per fitur, koefisien, pohon) ada di
lampiran.

## Lampiran: keluaran `data:signal` (12 Des 2026)

Lihat `docs/research/data/signal-check-output.md` (disalin persis dari terminal).
