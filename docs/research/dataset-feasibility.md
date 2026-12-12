# Uji kelayakan dataset Rug or Run (data nyata CoinGecko onchain)

Tanggal uji: 12 Des 2026 (data ditarik 11–12 Des 2026 UTC). Plan: Analyst (pro-api). Total call API yang dipakai uji ini: **746** (termasuk probe).
Semua angka di dokumen ini dihitung dari respons API yang benar-benar diterima di sesi ini. Data mentah per pool ada di
`docs/research/data/sample-pools.json` (+ ringkasan `sample-pools.csv`), dan skripnya di `docs/research/scripts/feasibility.mjs`.

---

## 1. Ringkasan dan rekomendasi

**Rekomendasi: jalan D, dengan A sebagai inti untuk demo.** Kartu historis dibangun dari pool OHLCV (harga, volume, jam aktif,
jumlah trade 24 jam pertama, DEX/launchpad). Pipeline B jalan di belakang untuk merekam snapshot lengkap (top10, mint/freeze authority,
holder) di umur 24 jam mulai sekarang. C (rekonstruksi onchain) tidak perlu untuk hackathon.

Temuan utama:

1. **Snapshot harga/volume T0+24 jam dan outcome T0+7d/T0+30d bisa direkonstruksi untuk hampir semua pool.** 323 dari 340 pool yang
   di-screen (95%) punya minimal satu candle di 24 jam pertama. Satu call OHLCV `hour` (limit 1000, `before_timestamp=T0+31d`) sudah
   mencakup T0−10d sampai T0+31d: cukup untuk kartu, animasi reveal, dan outcome sekaligus. Pool yang sudah mati tetap mengembalikan data.
2. **Likuiditas historis tidak tersedia sebagai data.** Yang ada: reserve saat ini (megafilter), event add/remove likuiditas
   (hanya PumpSwap dan Meteora DAMM v2, sejak Mei 2026), dan proxy back-projection constant-product yang saya hitung sendiri.
   **Top10 holder % dan mint/freeze authority hanya status saat ini**, jadi tidak boleh tampil di kartu (bocor jawaban).
3. **Kondisi likuiditas di aturan brief praktis tidak berpengaruh.** Pada 323 pool, aturan brief dengan dan tanpa kondisi likuiditas
   hanya berbeda pada 1 pool. Kondisi yang menentukan adalah *volume death*.
4. **Aturan price-only (−90%) hampir tidak menangkap rug.** Pool mati berhenti diperdagangkan, jadi harganya "membeku". Dari 54 RUG
   (aturan R7, 30d) di set game, **39 RUG hanya karena volume mati**; median harga pool RUG di T0+30d masih **50%** dari harga kartu.
5. **Distribusi alami di set game (token baru di venue launch, volume 24 jam pertama ≥ $10.000, n=72):**
   aturan usulan R7 di 30d = **75% RUG** (54/72); R6 di 7d = **42% RUG** (30/72). Untuk 30d perlu sampling bertingkat
   (stratified by label) supaya deck sekitar 60:40.
6. **Kuota bukan masalah.** Dataset 1.000 kartu seimbang (60:40, 30d) butuh sekitar **5.500–12.000 call** (1–2,5% dari 500k).
   Pipeline harian B sekitar **2.000 call/hari** (≈60k/bulan, 12%). Bermain game tidak memakai call (dilayani dari DB).
7. **Risiko terbesar bukan data, tapi sinyal kartu.** Pada n=72, fitur kartu dari OHLCV saja (volume 24 jam, harga kartu vs high 24 jam,
   harga kartu vs harga pembukaan) hampir tidak membedakan RUG dari RUN (tingkat RUG per tertil datar: 17/24, 17/24, 20/24).
   Kalau kartu hanya berisi OHLCV, game berisiko terasa seperti tebak-tebakan di base rate. Inilah alasan B perlu jalan paralel.
8. **Koreksi asumsi brief:** pool `pump-fun` (bonding curve) dari megafilter tidak berguna (0 dari 22 punya volume 24 jam pertama ≥ $1.000,
   0 yang lulus). Sumber utama yang realistis adalah **pool PumpSwap (token pump.fun yang sudah lulus)**: 34 dari 50 lolos filter.
   Artinya T0 = waktu listing di DEX (graduation), bukan waktu token dibuat.

---

## 2. Metodologi

Endpoint yang dipakai (semua `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`, docs diverifikasi lewat `.md`):

| Langkah | Endpoint | Catatan dari docs dan uji |
| --- | --- | --- |
| Daftar pool 30–60 hari | `GET /onchain/pools/megafilter?networks=solana&dexes=<dex>&pool_created_hour_min=..&pool_created_hour_max=..&sort=pool_created_at_desc&include=base_token,quote_token,dex` | Analyst+. 20 pool/halaman. Filter umur pool dalam jam berfungsi. Halaman 2 dan 10 berhasil, halaman 50 kosong (jendela 24 jam sudah habis atau ada batas halaman, belum terbukti yang mana). Pool mati (reserve $0,002) ikut muncul. |
| Harga/volume | `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?limit=1000&before_timestamp=T0+31d` | Maks 1000 candle/call. Histori Analyst sejak Sep 2021. Interval tanpa swap dilewati (default). |
| Harga dalam quote token | sama, `currency=token` | Dipakai untuk proxy likuiditas CPMM. |
| Token (launchpad, authority, top10) | `GET /onchain/networks/solana/tokens/{token}/info` | Ada `mint_authority`, `freeze_authority`, `holders.distribution_percentage.top_10`, `holders.last_updated`, `launchpad_details` (graduation, `migrated_destination_pool_address`). Semua status **saat ini**. |
| Trade 24 jam pertama | `GET /onchain/networks/solana/pools/{pool}/trades/range?from=T0&to=T0+24h&per_page=300` | Analyst+. Rentang maks 30 hari, cursor. 1 call = hitungan pasti kalau <300 trade, selain itu "≥300". |
| Holder historis | `GET /onchain/networks/solana/tokens/{token}/holders_chart?days=max` | Analyst+, **Beta**. `days=max` = mingguan; `days=30` harian hanya 30 hari terakhir; `days=7` resolusi penuh 7 hari terakhir. |
| Event likuiditas | `GET /onchain/networks/solana/pools/{pool}/liquidity_events` | Analyst+. **Hanya PumpSwap dan Meteora DAMM v2**, histori sejak Mei 2026. DEX lain → 400 ("Liquidity events are not tracked for this network or DEX"). |

Sampling (deterministik, seed tetap):

1. **Pass 1:** 10 DEX × 4 jendela umur (720–888, 888–1056, 1056–1224, 1224–1440 jam) = 40 call megafilter.
2. **Pass 2 (oversample venue launch):** PumpSwap, Raydium, Raydium LaunchLab, Meteora DBC, Meteora DAMM v2 × 4 jendela geser = 20 call.
   Total kandidat: **1.011 pool** (setelah membuang base token mayor seperti SOL/USDC/USDT/LST).
3. **Screen:** acak 22 per DEX (pass 1) + 28 per DEX (pass 2) = **340 pool**, masing-masing 1 call OHLCV. Untuk pool launchpad
   ditambah token info dan, kalau sudah lulus, OHLCV pool tujuan migrasi (digabung per jam: volume dijumlah, harga diambil dari pool
   dengan volume terbesar di jam itu).
4. **Deep subset:** **62 pool** (maks 8 per DEX, syarat volume 24 jam pertama ≥ $1.000): trades/range, holders_chart, token info,
   OHLCV `currency=token` (CPMM), liquidity_events (PumpSwap/DAMM v2).

T0 pool di sampel: 13 Okt 2026 12:46 UTC s/d 11 Nov 2026 17:44 UTC. Semua titik T0+30d sudah lewat saat uji.

Definisi yang dipakai skrip:

- **Harga kartu** = close candle jam terakhir yang dimulai sebelum T0+24h (candle selesai ≤ T0+24h).
- **Harga di T0+H** = close candle terakhir sebelum T0+H (forward-fill; kalau tidak ada trade, harga membeku).
- **Volume harian** = jumlah volume candle per jendela 24 jam yang berakhir di T0+H (7 jendela).
- **Set game (L)** = venue launch (PumpSwap, Raydium AMM/CPMM, Raydium LaunchLab, Meteora DBC, Meteora DAMM v2, pump.fun, LetsBonk)
  + base token tanpa `coingecko_coin_id` (token baru) + volume 24 jam pertama ≥ $10.000 → **n=72**.

---

## 3. Ketersediaan field per titik waktu

Legenda: **Ada** = data historis langsung dari API. **Proxy** = bisa diperkirakan dengan asumsi. **Tidak ada** = hanya nilai saat ini.

| Field | T0 | T0+24h (kartu) | T0+7d / T0+30d (outcome) | Bukti dari uji |
| --- | --- | --- | --- | --- |
| Waktu pembuatan pool | Ada | – | – | `pool_created_at` di megafilter, 1.011/1.011 |
| Harga USD | Ada | **Ada** | **Ada** | 323/340 punya harga kartu; semua 323 punya harga 7d dan 30d |
| Volume USD (per jam/hari) | Ada | **Ada** | **Ada** | dari OHLCV `hour` |
| Jam aktif di 24 jam pertama | – | **Ada** | Ada | jumlah candle; 100 dari 109 pool bervolume ≥$10k aktif ≥12 jam |
| Jumlah trade 24 jam pertama | – | **Ada** (terbatas) | – | 62/62 berhasil; 44/62 "≥300" (butuh paging untuk angka pasti, belum diuji) |
| Harga dalam quote token | Ada | Ada | Ada | 24/24 pool CPMM |
| Likuiditas/reserve USD | – | **Proxy** | **Proxy** | back-projection CPMM 24/24 pool (median kartu ≈ $7.250). Valid hanya jika tidak ada add/remove sejak titik itu |
| Event add/remove likuiditas | – | Ada (PumpSwap, DAMM v2) | Ada (PumpSwap, DAMM v2) | 16/16 call OK; 7 berisi event; 5 punya event remove |
| Reserve saat ini | – | – | Ada sebagai "sekarang" | megafilter; 104/340 pool kini < $1.000 |
| Jumlah holder | – | **Proxy** (mingguan, Beta) | Proxy | 62/62 OK, 61 punya titik ≤ kartu; lompatan aneh (contoh 162 → 22.950 dalam seminggu) |
| Top10 holder % | – | **Tidak ada** | Tidak ada | hanya `token info` sekarang (62/62) |
| Mint / freeze authority | – | **Tidak ada** | Tidak ada | status sekarang: `no` 28, `null` (tidak diketahui) 32, `yes` 2 |
| DEX / launchpad | Ada | Ada | Ada | relasi `dex` + `launchpad_details` |
| Status graduation | – | Proxy (`completed_at`) | Ada | 1 dari 274 pool venue launch yang di-screen bermigrasi |

**Aturan anti-bocor:** semua field "Tidak ada" dan reserve/holder "sekarang" hanya boleh tampil di layar reveal, dengan label waktu.

---

## 4. Distribusi hasil per aturan

Aturan yang diuji (dievaluasi di T0+7d dan T0+30d terhadap harga kartu):

| Kode | Aturan RUG (satu terpenuhi = RUG) |
| --- | --- |
| R0 | Brief: likuiditas < $1.000 (proxy CPMM, hanya pada 24 pool deep) ATAU harga < 10% kartu ATAU volume harian < $100 di setiap hari dari 7 hari terakhir (6 hari untuk 7d) |
| R1a / R1b / R1c | Price-only: harga < 10% / 20% / 50% harga kartu |
| R2 | Volume death: volume harian < $100 selama 3 hari terakhir |
| R3 | Harga < 20% kartu ATAU volume death 3 hari |
| R4 | Harga < 10% kartu ATAU volume 24 jam terakhir < $500 |
| R5 | Relatif: harga < 30% kartu ATAU volume 24 jam terakhir < 1% volume 24 jam kartu |
| R6 | Harga < 10% kartu ATAU volume death 3 hari |
| R7 | R0 tanpa likuiditas: harga < 10% kartu ATAU volume harian < $100 di setiap hari dari 7 hari terakhir (6 untuk 7d) |
| R8 | R7 + reserve **sekarang** < $1.000 (proxy yang bocor waktu, hanya pembanding) |

Jumlah RUG / n (persen RUG). **A** = semua pool dengan harga kartu; **D** = volume 24 jam pertama ≥ $10k (semua DEX);
**L** = set game; **P** = PumpSwap dengan volume ≥ $10k.

| Aturan | A 7d | A 30d | D 7d | D 30d | L 7d | L 30d | P 7d | P 30d |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R0 | 164/323 (51%) | 250/323 (77%) | 19/109 (17%) | 66/109 (61%) | 17/72 (24%) | 54/72 (75%) | 8/34 (24%) | 26/34 (76%) |
| R1a | 10/323 (3%) | 27/323 (8%) | 7/109 (6%) | 20/109 (18%) | 7/72 (10%) | 15/72 (21%) | 3/34 (9%) | 7/34 (21%) |
| R1b | 16/323 (5%) | 46/323 (14%) | 12/109 (11%) | 33/109 (30%) | 11/72 (15%) | 25/72 (35%) | 6/34 (18%) | 12/34 (35%) |
| R1c | 42/323 (13%) | 79/323 (24%) | 32/109 (29%) | 52/109 (48%) | 26/72 (36%) | 39/72 (54%) | 11/34 (32%) | 20/34 (59%) |
| R2 | 185/323 (57%) | 259/323 (80%) | 29/109 (27%) | 67/109 (61%) | 25/72 (35%) | 58/72 (81%) | 14/34 (41%) | 27/34 (79%) |
| R3 | 196/323 (61%) | 275/323 (85%) | 39/109 (36%) | 82/109 (75%) | 34/72 (47%) | 66/72 (92%) | 19/34 (56%) | 32/34 (94%) |
| R4 | 257/323 (80%) | 288/323 (89%) | 59/109 (54%) | 85/109 (78%) | 53/72 (74%) | 68/72 (94%) | 25/34 (74%) | 32/34 (94%) |
| R5 | 182/323 (56%) | 224/323 (69%) | 71/109 (65%) | 89/109 (82%) | 59/72 (82%) | 69/72 (96%) | 29/34 (85%) | 33/34 (97%) |
| R6 | 191/323 (59%) | 268/323 (83%) | 34/109 (31%) | 75/109 (69%) | 30/72 (42%) | 62/72 (86%) | 16/34 (47%) | 29/34 (85%) |
| **R7** | 164/323 (51%) | 249/323 (77%) | 19/109 (17%) | 66/109 (61%) | 17/72 (24%) | **54/72 (75%)** | 8/34 (24%) | 26/34 (76%) |
| R8 | 188/323 (58%) | 258/323 (80%) | 27/109 (25%) | 70/109 (64%) | 21/72 (29%) | 56/72 (78%) | 8/34 (24%) | 26/34 (76%) |

Pembacaan:

- **Filter aktivitas awal sangat mengubah rasio.** Tanpa filter (A), 30d R7 = 77% RUG, dan banyak kartu yang trivial (pool yang dari awal
  nyaris tanpa trade). Dengan filter ≥ $10k (D), R7 30d turun ke 61%.
- **R0 vs R7 identik kecuali 1 pool.** Di 24 pool CPMM deep, proxy likuiditas T0+30d < $1.000 hanya pada 3 pool, dan hampir semuanya
  sudah tertangkap volume death. Pool PumpSwap jarang turun di bawah $1.000 (reserve sekarang: median $1.510, hanya 8/50 < $1.000),
  karena LP hasil graduation terkunci.
- **Per DEX di set L (R7 30d):** PumpSwap 26/34, Raydium 8/11, Meteora DAMM v2 8/11, Raydium LaunchLab 7/10, Meteora DBC 5/6.
- **DEX yang tidak cocok untuk game:** Raydium CLMM, Meteora DLMM, Orca didominasi token lama/stable-like (punya `coingecko_coin_id`
  di 7/22, 17/22, 11/22 sampel; beberapa pool CLMM reserve puluhan juta dolar dengan harga rasio ≈1,00). Kartu seperti itu trivial RUN.

---

## 5. Aturan final usulan

**Mode historis (horizon 30 hari), aturan R7 v1:**

> Untuk pool P dengan T0 = `pool_created_at`, ambil OHLCV `hour` (USD) dari CoinGecko.
> Harga kartu `p0` = close candle terakhir yang dimulai sebelum T0+24h.
> Harga outcome `p30` = close candle terakhir yang dimulai sebelum T0+30d.
> Volume harian `v_k` = jumlah volume candle di jendela [T0+30d−k·24h, T0+30d−(k−1)·24h), k = 1..7.
> **RUG** jika `p30 < 0,10 × p0` ATAU semua `v_1..v_7 < $100`. Selain itu **RUN**.
> Untuk pool launchpad yang sudah lulus, seri OHLCV digabung dengan pool tujuan migrasi (`launchpad_details.migrated_destination_pool_address`).

Kenapa: deterministik, bisa dihitung ulang siapa pun dari satu endpoint publik, tidak butuh likuiditas historis (yang tidak ada),
dan di data nyata hasilnya sama dengan aturan brief (beda 1 dari 323).

Opsional (tidak mengubah hasil di sampel, tapi bagus untuk edukasi): untuk PumpSwap/DAMM v2, tandai "LP ditarik" kalau
`liquidity_events` berisi `remove` dalam 30 hari. Tampilkan di reveal sebagai penjelasan, bukan sebagai syarat label.

**Mode Live / horizon 7 hari, aturan R6:** RUG jika `p7 < 0,10 × p0` ATAU volume harian < $100 di setiap hari dari 3 hari terakhir.
Di set L: 42% RUG (30/72), seimbang tanpa sampling bertingkat.

Tulis aturan + versi (`rules_version`) di README dan simpan di tabel `outcomes`.

---

## 6. Strategi sampling

1. **Sumber kandidat:** megafilter per DEX venue launch (prioritas PumpSwap, lalu Raydium AMM/CPMM, Meteora DAMM v2, Raydium LaunchLab,
   Meteora DBC) dengan jendela umur sempit (misalnya 6 jam) supaya halaman tidak habis. Buang base token mayor dan token dengan
   `coingecko_coin_id` (token lama).
2. **Filter kartu tidak trivial (dari call OHLCV yang sama, tanpa biaya tambahan):** volume 24 jam pertama ≥ $10.000 DAN aktif
   ≥ 12 dari 24 jam. Opsional: ≥ 300 trade di 24 jam pertama (1 call `trades/range`; 44/62 pool deep lolos).
3. **Sampling bertingkat berdasarkan label:** label sudah diketahui offline, jadi deck disusun dengan rasio tetap **60 RUG : 40 RUN**
   (dalam rentang 50:50–65:35). Pakai seed acak yang bisa dibuktikan (misalnya hash blok Solana) untuk memilih dari masing-masing kelompok.
   Rasio deck jangan diumumkan per ronde; per Daily Challenge (5 token) rasio boleh acak 2–4 RUG supaya tidak bisa ditebak dari hitungan.
4. **Stratifikasi tambahan:** ratakan per DEX/venue dan per minggu peluncuran supaya kartu tidak didominasi PumpSwap.
5. **Kebutuhan kandidat:** RUN di set L ≈ 25% (18/72). Untuk 1.000 kartu 60:40 dibutuhkan 400 RUN ⇒ ≈ 1.600 pool lolos filter.

---

## 7. Perhitungan kuota

Rasio dari uji ini: venue launch campuran 72 lolos dari 274 yang di-screen (26%, ≈ 3,8 screen per pool lolos); PumpSwap saja 34/50 (68%,
≈ 1,47 screen per pool lolos). 45% pool venue launch campuran adalah launchpad (butuh +1 call token info). Megafilter: 20 pool/call.

**Call per token:**

| Keperluan | Call | Keterangan |
| --- | --- | --- |
| Kartu + reveal + outcome 7d/30d | **1** | OHLCV `hour` limit 1000 mencakup T0−10d s/d T0+31d |
| Launchpad yang lulus | +1 (info) +1 (OHLCV pool migrasi) | |
| Pengayaan kartu (trade 24 jam, holder mingguan, authority/top10 untuk reveal) | +3 | trades/range, holders_chart, token info |
| Bagian dari discovery | 1/20 | megafilter |

**Dataset awal 1.000 kartu (30d, deck 60:40, butuh ≈ 1.600 pool lolos):**

| Skenario | Screen OHLCV | Info launchpad | Megafilter | Pengayaan 1.000 kartu | Total | % dari 500k |
| --- | --- | --- | --- | --- | --- | --- |
| Venue launch campuran | ≈ 6.100 | ≈ 2.750 | ≈ 305 | 3.000 | **≈ 12.150** | 2,4% |
| PumpSwap saja | ≈ 2.350 | 0 | ≈ 120 | 3.000 | **≈ 5.470** | 1,1% |
| Tanpa sampling bertingkat (1.000 lolos, campuran) | ≈ 3.800 | ≈ 1.710 | ≈ 190 | 3.000 | **≈ 8.700** | 1,7% |

Waktu: 12.150 call pada 400 RPM ≈ 30 menit; pada ~130 RPM (laju uji ini) ≈ 1,5 jam. Jauh di bawah batas 500 RPM.

**Operasional harian (pipeline B, opsional):** megafilter menunjukkan 20 pool PumpSwap tercipta dalam 1,6–7,7 jam ⇒ ≈ 60–300 pool/hari.

| Tugas | Call/hari |
| --- | --- |
| Discovery per jam (5 venue × 24 jam, 1–2 halaman) | 120–240 |
| Snapshot umur 24 jam (≤ 200 token × 4: OHLCV, token info, top_holders [endpoint ini tidak diuji], trades/range) | ≤ 800 |
| Settle 7d dan 30d (≤ 200 token × 2 titik × 2 call) | ≤ 800 |
| Bermain game (semua dari DB) | 0 |
| **Total** | **≈ 2.000/hari ≈ 60k/bulan (12% dari 500k)** |

---

## 8. Jalan yang direkomendasikan: D, dengan A sebagai inti

| Jalan | Penilaian dari data |
| --- | --- |
| A | **Layak dan murah.** Harga, volume, jam aktif, trade count, DEX/launchpad di T0+24h tersedia historis. Outcome 7d/30d bisa dihitung untuk 100% pool yang punya harga kartu. |
| B | Satu-satunya cara jujur untuk top10, mint/freeze authority, dan holder di T0+24h. **Tapi:** snapshot yang direkam mulai 12 Des baru settle 30d pada ≥ 11 Jan 2027, setelah batas submit (15 Des) dan setelah plan Analyst gratis berakhir (31 Des 2026). Settle 7d paling cepat 19 Des. Untuk demo, B hanya bisa tampil sebagai kartu "Live, menunggu hasil". |
| C | Akurat untuk riwayat authority, tapi kompleks dan bukan data CoinGecko (melemahkan kriteria "CoinGecko data at work"). Tidak untuk hackathon. |
| **D** | **Dipilih.** A untuk feed historis + Daily Challenge sekarang. B jalan di cron (PumpSwap dulu) untuk mode Live 7d dan memperkaya kartu bertahap. |

---

## 9. Risiko

1. **Sinyal kartu lemah kalau hanya OHLCV.** Di set L (n=72), tingkat RUG per tertil fitur kartu: volume 24 jam 17/24, 17/24, 20/24;
   harga kartu/high 24 jam 18/24 di ketiga tertil; harga kartu/harga buka 20/24, 16/24, 18/24. Hanya jam aktif yang sedikit membedakan
   (tertil terendah 20/22 RUG). Detective harus jujur bahwa banyak kartu memang sulit; nilai edukasi lebih banyak di reveal.
2. **Harga membeku di pool mati.** Animasi reveal akan terlihat "datar", bukan "crash". Tampilkan volume bersama harga supaya
   kematian terlihat.
3. **Bias megafilter.** Megafilter hanya mengindeks sebagian pool pump.fun (20 pool per 1–2,7 jam, jauh di bawah jumlah peluncuran
   pump.fun sebenarnya). Belum terbukti apa kriteria indeksnya. Sampel bukan populasi semua token Solana.
4. **Proxy likuiditas CPMM tidak valid jika LP berubah.** 5 dari 16 pool PumpSwap/DAMM v2 punya event `remove`. Jangan tampilkan
   proxy sebagai angka pasti.
5. **holders_chart Beta**, mingguan untuk token berumur > 30 hari, dengan lompatan yang tidak masuk akal. Jangan dipakai di kartu tanpa label "perkiraan".
6. **Reverse search.** Harga USD + waktu pool bisa dicocokkan ke GeckoTerminal. Normalisasi chart (indeks 100 = harga kartu) dan sembunyikan tanggal.
7. **Plan Analyst berakhir 31 Des 2026.** Cache seluruh dataset di DB sebelum itu.
8. **Skrip** menulis cache (`raw/`, `candidates.json`) di folder skrip. Saat dijalankan dari repo, set `RAW_DIR` dan jalankan dari folder di luar repo, jangan commit `raw/`.

---

## 10. Yang belum terbukti

- ~~Batas kedalaman halaman megafilter~~ **Terbukti 12 Des 2026: tidak ada batas yang terlihat.** Semua pool Solana umur 30–60 hari: 521 halaman (≈ 10.400 pool); PumpSwap 30–60 hari: 125 halaman (≈ 2.480 pool, ≈ 83/hari); PumpSwap 30–180 hari: halaman 1.999 masih penuh (30 Agu 2026). Target dataset hackathon: ≈ 10.000 kartu (Practice 1.000, Quick 7.000, Royale 2.000), mulai dari 1.000 untuk uji sinyal.
- Biaya paging `trades/range` untuk menghitung trade pasti saat ≥ 300 trade (hanya halaman pertama yang diuji).
- Akurasi proxy likuiditas CPMM terhadap likuiditas sebenarnya (tidak ada ground truth historis untuk dibandingkan).
- Arti tepat titik mingguan `holders_chart` (awal atau akhir minggu).
- Apakah OHLCV `minute` tersedia penuh untuk 24 jam pertama pool berumur 30–60 hari (hanya `hour` yang diuji).
- Apakah rasio RUG:RUN di sampel (n=72 untuk set game) stabil di ribuan pool dan di bulan lain.
- Apakah pemain bisa mengalahkan base rate dengan kartu A saja (perlu playtest).
- Ketersediaan Coin Insights (AI) untuk token kecil tidak diuji di sini.

---

## Lampiran: cara menjalankan ulang

```bash
export COINGECKO_API_KEY=...   # dari .env, jangan di-commit
cd <folder kerja di luar repo>; cp <repo>/docs/research/scripts/feasibility.mjs .
node feasibility.mjs collect     # pass 1 (40 call); 'collect 2' untuk pass 2 (20 call)
node feasibility.mjs screen      # 1–3 call per pool; 'screen 2' untuk pass 2
node feasibility.mjs deep        # 2–5 call per pool deep
node feasibility.mjs analyze     # 0 call, menulis sample-pools.json
```

Semua respons di-cache berdasarkan URL, jadi menjalankan ulang tidak memakai call. Key hanya dibaca dari env.
Sumber data: CoinGecko API (GeckoTerminal onchain).
