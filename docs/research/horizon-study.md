# Studi horizon: 7 hari vs 30 hari (12 Des 2026)

Pertanyaan: label RUG/RUN dihitung sampai hari ke berapa setelah T0? Data: 1.013 kartu yang lolos
filter (satu per token), seri OHLCV per jam yang sudah tersimpan, tanpa call API baru. Label
dihitung ulang dengan bentuk aturan R6/R7 (`backend/src/data/rules.ts`). Model: regresi logistik
L2 dan pohon keputusan, 5-fold CV diulang 5 kali. Reproduksi:
`pnpm --filter @beagly/backend data:horizons`. Output mentah ada di bawah.

## Keputusan

**Horizon utama = 7 hari, aturan R6v1 apa adanya** (RUG jika harga di T0+7d < 10% harga kartu,
atau volume harian < $100 pada 3 hari terakhir sebelum T0+7d). Deck **50:50**.

Alasan:

1. **Sinyalnya nyata di 7 hari, nyaris tidak ada di 30 hari.**
   - AUC 7 hari 0,764, akurasi 74,8%, sementara tebak sisi mayoritas hanya 64%.
   - AUC 30 hari 0,651, akurasi 65,5%, sama dengan selalu menjawab RUG (65,3%).
   - Pemain yang belajar membaca kartu bisa unggul di 7 hari. Di 30 hari tidak bisa.
2. **Tetap berlaku untuk token yang masih ramai di jam ke-24.** Sinyal 7 hari bukan sekadar
   "token yang sudah sepi pasti mati":

   | Subset | AUC 7d | AUC 30d |
   | --- | --- | --- |
   | Token yang masih ada trade di jam terakhir (n = 934) | 0,743 | 0,631 |
   | `active_hours` ≥ 20 (n = 829) | 0,709 | 0,611 |

3. **Stabil antar venue dan antar bulan.**
   - AUC 7 hari per venue: PumpSwap 0,772, Raydium 0,762, Meteora DAMM v2 0,678.
   - AUC 30 hari Meteora DBC hanya 0,340, artinya tidak stabil.
   - Porsi RUG 7 hari per bulan berkisar 27–45%.
4. **Ambang tidak disetel ulang setelah melihat hasil.** Beberapa varian 7 hari punya AUC lebih
   tinggi, misalnya floor 0,05 (0,797) dan "mati" < $500 (0,779). Memilih ambang karena AUC-nya
   paling tinggi berarti aturan disesuaikan dengan model. R6v1 sudah ditulis sebelum studi ini
   (`dataset-feasibility.md` §5), jadi R6v1 yang dipakai. Varian tadi hanya bukti bahwa hasilnya
   tidak rapuh terhadap ambang.
5. **Pasokan kartu lebih besar.**
   - Token cukup berumur 7 hari, jadi token Nov–Des ikut masuk.
   - 7 hari kurang dari 3 hari tidak dipilih: RUG cuma 17%, jadi pasokan deck seimbang terlalu
     kecil dan hampir semua token "selamat".

## Konsekuensi yang harus jujur di produk

- **Separuh token yang RUN di 7 hari mati sebelum hari ke-30** (324 dari 648). RUN berarti
  "selamat minggu pertama", **bukan** "token aman". Copy UI dan reveal wajib menyebut ini.
- Reveal memutar grafik sampai T0+7d (jawaban). Sesudahnya boleh ada bagian terpisah "yang
  terjadi setelahnya" sampai T0+30d, yang jelas bukan bagian dari jawaban. Detective boleh
  menyebut "X% token RUN di minggu pertama mati sebelum hari ke-30" dari kartu yang sudah
  di-reveal.
- RUG di 7 hari lebih sering karena volume mati (75%) daripada harga jatuh > 90% (25%). Label
  RUG = "harga hancur atau trading mati", sesuai definisi aturan.
- Deck 50:50: dengan RUG 36%, deck 60:40 justru membuat RUG kelebihan sampel. Pada 50:50 tidak
  ada strategi "selalu jawab satu sisi" yang menang.
- **Pasokan sekarang:** 365 RUG / 648 RUN, jadi deck 50:50 maksimal 730 kartu. Untuk target
  ±10.000 kartu perlu sekitar 14.000 token yang lolos, kira-kira 150 ribu call. Kuota Analyst
  (500 ribu, sampai 31 Des) masih cukup. Koleksi lanjutan berjalan dengan `data:collect`.

## Uji ulang di 2.800 token (12 Des 2026, malam)

Koleksi kedua (`data:collect --target 3000 --scale 3`, token dari umur 8 hari, 26.314 call, 5
timeout) menaikkan sampel dari 1.013 ke **2.800 token** yang lolos filter. Keputusan **tetap**:
7 hari (R6v1) dengan deck 50:50.

| variant | n | RUG % | logistic AUC (5×5 CV) | akurasi | selalu-mayoritas |
| --- | --- | --- | --- | --- | --- |
| 3d | 2800 | 19,6% | 0,852 | 85,5% | 80,4% |
| **7d (R6v1)** | 2800 | 41,1% | **0,758** | 72,5% | 58,9% |
| 14d | 2612 | 51,1% | 0,690 | 63,9% | 51,1% |
| 30d (R7v1) | 2189 | 68,1% | 0,663 | 68,0% | 68,1% |

- AUC 7 hari hampir sama dengan sampel pertama (0,764 → 0,758). 30 hari tetap tidak lebih baik
  dari selalu menebak RUG (akurasi 68,0% vs 68,1%).
- **Uji waktu** (latih minggu < 12 Okt n=1.293, uji ≥ 12 Okt n=1.507): AUC 7 hari 0,747
  (logistik, semua fitur). Sinyal bertahan untuk token yang lebih baru. Untuk 30 hari, uji waktunya sendiri (latih < 28 Sep, n=824) memberi 0,672.
- 7d → 30d: dari 1.344 token RUN di 7 hari yang sudah berumur 30 hari, **712 (53%) jadi RUG di
  30 hari**. "RUN = selamat minggu pertama, bukan aman" tetap benar.
- RUG per venue (7d): pumpswap 46,4% (n=1.715), raydium 34,1%, meteora-damm-v2 21,3%,
  raydium-launchlab 53,2%, meteora-dbc 29,5%. RUG per bulan naik dari 35,8% (Sep) ke 47,1% (Nov).
- Pohon depth-3 (7d): cabang terkuat `price_change_pct ≤ −91%` dan `active_hours ≤ 22` lalu
  `top_hour_volume_share > 0,97` → RUG 92% (n=133); `price_change_pct` −91%…+806% dan
  `active_hours > 19` → RUG 22% (n=1.589).
- Pasokan deck 50:50 (R6v1): 1.150 RUG dan 1.650 RUN yang punya hasil 7 hari, jadi paling banyak
  2.300 kartu.

Reproduksi: `pnpm --filter @beagly/backend data:horizons` dan `data:signal`.

## Belum terbukti

- Apakah **pemain manusia** bisa melampaui base rate. Ini baru kemampuan model sederhana.
- Sampel condong ke Sep–Nov (2.565 dari 2.800 pada uji ulang).
- Fitur wallet dan trade masih berupa sampel, jadi nilainya batas bawah (lihat `signal-check.md`).

## Output mentah

Cards (qualifying, one per token): 1013

| variant | n | RUG % | via price | logistic AUC (5×5 CV) | accuracy | always-majority | tree AUC |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 3d | 1013 | 17.0% | 22.1% | 0.826 (0.818–0.829) | 86.3% | 83.0% | 0.800 |
| 7d (R6v1) | 1013 | 36.0% | 24.7% | 0.764 (0.758–0.770) | 74.8% | 64.0% | 0.741 |
| 14d | 1013 | 48.6% | 30.1% | 0.684 (0.681–0.687) | 63.9% | 51.4% | 0.654 |
| 21d | 1013 | 54.6% | 32.2% | 0.655 (0.651–0.661) | 61.0% | 54.6% | 0.643 |
| 30d (R7v1) | 1013 | 65.3% | 31.2% | 0.651 (0.642–0.662) | 65.5% | 65.3% | 0.634 |
| 7d floor 0.2 | 1013 | 43.0% | 38.5% | 0.710 (0.707–0.714) | 68.2% | 57.0% | 0.700 |
| 7d floor 0.05 | 1013 | 32.5% | 16.1% | 0.797 (0.790–0.806) | 78.1% | 67.5% | 0.779 |
| 7d dead $500 | 1013 | 49.9% | 17.8% | 0.779 (0.773–0.785) | 72.5% | 50.1% | 0.759 |
| 7d price only | 1013 | 8.9% | 100.0% | 0.884 (0.875–0.889) | 92.7% | 91.1% | 0.810 |

| from → to | RUN→RUN | RUN→RUG | RUG→RUN | RUG→RUG |
| --- | --- | --- | --- | --- |
| 7d (R6v1) → 30d (R7v1) | 324 | 324 | 28 | 337 |
| 7d (R6v1) → 14d | 477 | 171 | 44 | 321 |
| 14d → 30d (R7v1) | 313 | 208 | 39 | 453 |

### 7d (R6v1) by venue

| venue | n | RUG % | logistic AUC |
| --- | --- | --- | --- |
| meteora-damm-v2 | 198 | 19.7% | 0.678 |
| meteora-dbc | 66 | 34.8% | 0.648 |
| pumpswap | 509 | 44.6% | 0.772 |
| raydium | 207 | 31.4% | 0.762 |
| raydium-launchlab | 33 | 33.3% | too few |

### 7d (R6v1) by launch month

| month | n | RUG % |
| --- | --- | --- |
| 2026-06 | 33 | 45.5% |
| 2026-07 | 44 | 27.3% |
| 2026-08 | 65 | 32.3% |
| 2026-09 | 359 | 32.6% |
| 2026-10 | 370 | 37.0% |
| 2026-11 | 142 | 44.4% |

### 30d (R7v1) by venue

| venue | n | RUG % | logistic AUC |
| --- | --- | --- | --- |
| meteora-damm-v2 | 198 | 54.0% | 0.615 |
| meteora-dbc | 66 | 74.2% | 0.340 |
| pumpswap | 509 | 69.7% | 0.694 |
| raydium | 207 | 63.3% | 0.635 |
| raydium-launchlab | 33 | 57.6% | too few |

### 30d (R7v1) by launch month

| month | n | RUG % |
| --- | --- | --- |
| 2026-06 | 33 | 66.7% |
| 2026-07 | 44 | 52.3% |
| 2026-08 | 65 | 58.5% |
| 2026-09 | 359 | 61.3% |
| 2026-10 | 370 | 69.7% |
| 2026-11 | 142 | 70.4% |

| variant | RUG | RUN | max 60:40 deck |
| --- | --- | --- | --- |
| 3d | 172 | 841 | 286 |
| 7d (R6v1) | 365 | 648 | 608 |
| 14d | 492 | 521 | 820 |
| 21d | 553 | 460 | 921 |
| 30d (R7v1) | 661 | 352 | 880 |
