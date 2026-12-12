# Riset CoinGecko Onchain (GeckoTerminal): data pasar untuk network `solana`

Tanggal riset: 11–12 Des 2026 (jam server API saat tes: 2026-12-11 ~17:45–17:55 UTC).
Plan: Analyst (pro-api). Base URL: `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`.
Total panggilan API sesi ini: ~100 (semua 200 kecuali yang memang dites untuk error).
Sampel respons mentah (dipangkas): `/private/tmp/claude-501/s/820460644228/scratchpad/cg-market/` (nama file disebut di tiap temuan). Folder itu ada di scratchpad sesi; salin ke repo kalau mau disimpan.

Scope dokumen ini: endpoint **market** onchain (pool, OHLCV, trades, liquidity events, dex, kategori, harga token). Security, holders, top traders, wallet, insights dibahas agent lain.

---

## 1. Ringkasan temuan

1. **Megafilter bisa dipakai untuk mencari "pool Solana yang dibuat 30–60 hari lalu".** `networks=solana&pool_created_hour_min=720&pool_created_hour_max=1440&sort=pool_created_at_desc` jalan. Filter umur memakai **jam relatif terhadap sekarang**. Urutan berdasarkan waktu buat **hanya ada `pool_created_at_desc`** (tidak ada asc). 20 pool per halaman. Tidak ada batas halaman yang terlihat: halaman 519 masih berisi (16 pool, akhir jendela), halaman 520 kosong. Jendela 30–60 hari ≈ **10.376 pool**.
2. **Megafilter makin jarang isinya untuk pool lama.** Pool umur 2 jam s/d 7 hari: ±20 pool per 25–35 detik (sama dengan `new_pools`). Umur 15 hari: 20 pool per 24 menit. Umur 30 hari: 20 per 41 menit. Umur 45 hari: hanya 11 pool dalam 1 jam. Artinya sebagian besar pool lama **tidak muncul lagi** di megafilter. Kriteria pemangkasannya tidak terdokumentasi (belum terbukti apa).
3. **Semua filter metrik megafilter memakai nilai SAAT INI**, bukan nilai historis (`reserve_in_usd_min`, `h24_volume_usd_min`, `fdv_usd_*`, `tx_count_*`, `holder_count_*`, `top_10_holders_percentage_*`, `price_change_percentage_*`). Kalau dipakai untuk memilih token lama, hasilnya bias ke token yang selamat dan membocorkan jawaban. Untuk sampling, pakai jendela umur + `dexes` saja.
4. **OHLCV pool benar-benar historis, sampai menit pertama launch.** Untuk pool umur ±45 hari, 58 hari, 6 bulan, 1 tahun, dan 2 tahun (Des 2024), `minute` dengan `before_timestamp=T0+24h` mengembalikan candle mulai dari menit pool dibuat. Timeframe: `day` (1), `hour` (1/4/12), `minute` (1/5/15), `second` (1/15/30), dan `second` juga historis. `limit` maksimal 1000. Selalu kirim `before_timestamp`: tanpa itu respons hanya berisi data terbaru (contoh: `minute` cuma 3 candle, `day` maksimal 6 bulan).
5. **Tidak ada histori likuiditas/reserve.** Objek pool hanya berisi snapshot saat ini (`reserve_in_usd`, `fdv_usd`, bucket `transactions`/`volume_usd`/`price_change_percentage` m5–h24). Endpoint `liquidity_events` (Analyst) hanya untuk **PumpSwap dan Meteora DAMM v2**, data mulai **Mei 2026**. Pump.fun dan Raydium mengembalikan `400`. Pada pool PumpSwap yang dites, setoran awal saat migrasi tidak muncul sebagai event `add`, jadi reserve tidak bisa direkonstruksi dari event saja.
6. **Trades historis tersedia lewat `/trades/range`** (Analyst): jendela absolut maksimal 30 hari, 300 trade per halaman, pagination `cursor`. Dites jalan untuk 24 jam pertama pool dari Okt 2026 dan Des 2024. Tiap trade punya `kind` (buy/sell), `volume_in_usd`, `tx_from_address`, harga. Jadi jumlah buy/sell, volume, dan wallet unik di T0+24h bisa dihitung ulang secara historis.
7. **Pool mati tetap mengembalikan data** (detail pool, OHLCV, trades range), termasuk pool Raydium dari Des 2024 yang reserve-nya tinggal $15.
8. **Aturan "likuiditas < $1.000 = RUG" bermasalah untuk bonding curve pump.fun.** Bonding curve pump.fun yang mati (volume 0, graduation 27,5%) tetap menunjukkan `reserve_in_usd` ≈ $1.300–2.300. Sebaliknya pool PumpSwap yang mati menunjukkan reserve $0,03–0,16. Aturan reserve tidak bisa dipakai sama rata untuk semua dex.
9. **Launchpad bisa dibedakan dari `dex` id**: `pump-fun` (bonding curve), `pumpswap` (pasca graduation), `raydium-launchlab`, `letsbonk-fun`, `meteora-dbc`, `meteora-damm-v2`, `bags-fm`, `moonshot`, `moonit`, `boop-fun`, `heaven`, dll. Filter `dexes` di megafilter jalan untuk semuanya. Pool bonding curve pump.fun punya `launchpad_details` (`graduation_percentage`, `completed`, `completed_at`, `migrated_destination_pool_address`).
10. **Biaya**: setiap request sukses (HTTP 200) = 1 credit. Request 4xx/5xx tidak memakai credit tetapi tetap dihitung ke batas RPM (docs `reference/authentication`). Tidak ada endpoint di scope ini yang terdokumentasi berbiaya lebih dari 1 credit.

---

## 2. Tabel endpoint

Plan "Semua paid" = tersedia di semua paid plan. "Analyst+" = Analyst, Lite, Pro, Enterprise (label di endpoint overview).

| Endpoint | Param penting | Plan | Historis / snapshot | Contoh field | Catatan dan bukti |
| --- | --- | --- | --- | --- | --- |
| `GET /onchain/pools/megafilter` | `networks`, `dexes` (hanya kalau 1 network), `pool_created_hour_min/max` (umur dalam jam), `sort`, `page`, `include=base_token,quote_token,dex,network`, `reserve_in_usd_min/max`, `h24_volume_usd_min/max`, `fdv_usd_min/max`, `tx_count_min/max` + `tx_count_duration` (5m/1h/6h/24h), `buys_*`, `sells_*`, `price_change_percentage_*` + duration, `buy_tax_*`, `sell_tax_*`, `holder_count_*`, `top_10_holders_percentage_*`, `checks` (`no_honeypot`, `good_gt_score`, `on_coingecko`, `has_social`), `quote_token_addresses`, `quote_token_preset` | Analyst+ | **Snapshot.** Hanya `pool_created_at` yang bersifat historis | sama dengan objek pool (lihat baris pool) | 20/halaman. Sort: `*_trending`, `h24_tx_count_*`, `h24_volume_usd_*`, `*_price_change_percentage_*`, `fdv_usd_*`, `reserve_in_usd_*`, `price_*`, `pool_created_at_desc`. `checks=no_honeypot` di Solana mengembalikan 0 pool (docs: "Not supported for Solana"). Bukti: `mf_30to60d_p1.json`, `mf_page_*.json`, `mf_dex_*.json`, `mf_filt_liq.json`, `mf_check_hp.json`, `mf_density_*.json`. ~30–40 KB/halaman, 0,5–3,3 s |
| `GET /onchain/networks/solana/pools/{address}` | `include`, `include_composition=true`, `include_volume_breakdown=true` | Semua paid | Snapshot | `pool_created_at`, `reserve_in_usd`, `fdv_usd`, `market_cap_usd` (null kalau token belum terverifikasi), `price_change_percentage` m5/m15/m30/h1/h6/h24, `transactions` m5…h24 (`buys`, `sells`, `buyers`, `sellers`, `unique_traders`), `volume_usd` m5…h24, `buy_volume_usd`/`sell_volume_usd`/`net_buy_volume_usd`, `base_token_balance`, `quote_token_balance`, `*_liquidity_usd`, `locked_liquidity_percentage`, `launchpad_details` | Bukti: `pool_pumpfun_dead.json`, `pool_pumpswap_xto.json`, `pool_bitty_dest.json`. ~2,5–2,9 KB |
| `GET /onchain/networks/solana/pools/multi/{addresses}` | sampai 50 alamat, `include`, `include_composition`, `include_volume_breakdown` | Semua paid (50 alamat butuh Analyst+) | Snapshot | sama dengan pool | Alamat yang tidak dikenal diabaikan tanpa error (dites: 7 alamat → 6 hasil). Pool 2024 yang mati tetap muncul. Bukti: `pools_multi.json`, `pools_multi_pumpfun.json` |
| `GET /onchain/networks/solana/new_pools` | `page`, `include` | Semua paid (>10 halaman butuh Analyst+) | Snapshot, hanya pool ≤48 jam | sama dengan pool | Halaman 1 = 20 pool dalam 28 detik (semua `pump-fun`); halaman 11 jalan. Bukti: `newpools_p1.json`, `newpools_p11.json` |
| `GET /onchain/networks/solana/trending_pools` | `duration`, `page`, `include` | Semua paid | Snapshot | sama dengan pool | Isinya pool yang sedang ramai, tidak berguna untuk sampling historis. Bukti: `trending_sol.json` |
| `GET /onchain/pools/trending_search` | `include` | Analyst+ | Snapshot | | Saat dites hanya 4 pool, semuanya bsc/eth. Bukti: `trending_search.json` |
| `GET /onchain/networks/solana/tokens/{token}/pools` | `include_inactive_source`, `page`, `sort` | Semua paid | Snapshot | sama dengan pool | Diurut gabungan likuiditas + volume. Untuk token pump.fun yang sudah graduate (`mihao`), pool bonding curve-nya **tidak** muncul di halaman 1–2. Bukti: `toppools_craic.json`, `toppools_mihao.json`, `toppools_mihao_p2.json` |
| `GET /onchain/search/pools` | `query` (alamat pool/token, nama, simbol), `network`, `page` | Semua paid | Snapshot | sama dengan pool | Cari alamat token `mihao` juga tidak mengembalikan pool bonding curve-nya. Bukti: `search_craic.json`, `search_mihao_addr.json` |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | `timeframe` = `day`/`hour`/`minute`/`second`; `aggregate` (day 1; hour 1,4,12; minute 1,5,15; second 1,15,30); `before_timestamp`; `limit` (default 100, maks 1000); `currency` (`usd`/`token`); `token` (`base`/`quote`/alamat); `include_empty_intervals` | Semua paid. Histori Sep 2021 s/d sekarang untuk Analyst+ (Basic: 6 bulan) | **Historis** | `ohlcv_list`: `[timestamp, open, high, low, close, volume]`, `meta.base`/`meta.quote` | Maks rentang 6 bulan per call. Interval tanpa swap dilewati kecuali `include_empty_intervals=true`. Urutan terbaru dulu. Bukti di bagian 3.4. 1000 candle jam dengan empty intervals ≈ 78 KB |
| `GET /onchain/networks/solana/tokens/{token}/ohlcv/{timeframe}` | sama | Analyst+ | Historis | | Docs: data dari **pool paling likuid** token itu saja, jadi tidak cocok untuk fase bonding curve. Tidak dites langsung |
| `GET /onchain/networks/solana/pools/{pool}/trades` | `trading_period` (`1d`/`7d`/`30d`), `per_page` (1–300), `cursor`, `trade_volume_in_usd_greater_than`, `token`, `include_anomalous` | Semua paid. `trading_period`, `cursor`, `per_page` butuh Analyst+ | Lookback relatif maks 30 hari dari sekarang | `block_timestamp`, `tx_hash`, `tx_from_address`, `kind`, `from/to_token_amount`, `price_from/to_in_usd`, `volume_in_usd`, `is_anomalous` | Tanpa param Analyst: 300 trade terakhir dari 24 jam terakhir. Bukti: `trades_craic_30d.json` (19 trade, cursor null) |
| `GET /onchain/networks/solana/pools/{pool}/trades/range` | `from`, `to` (wajib, ISO `YYYY-MM-DDTHH:MM` atau unix, jarak maks 30 hari, inklusif), `per_page` (default 100, maks 300), `cursor` | Analyst+ | **Historis** | sama dengan trades | Dites untuk 24 jam pertama pool Okt 2026 (467 trade, 2 halaman) dan Des 2024 (≥300 trade). Urutan terbaru dulu. Bukti: `trades_craic_range_T0.json`, `trades_craic_range_T0_p2.json`, `trades_r2024_range_T0.json`. 300 trade ≈ 290 KB |
| `GET /onchain/networks/solana/pools/{pool}/liquidity_events` | `kind` (`add`/`remove`), `volume_in_usd_greater_than`, `per_page` (1–50, default 20), `cursor` | Analyst+ | Historis sejak Mei 2026, **hanya PumpSwap dan Meteora DAMM v2** | `block_timestamp`, `kind`, `base_token_amount`, `quote_token_amount`, harga USD kedua token, `volume_in_usd`, `tx_from_address` | Pump.fun dan Raydium: `400 "Liquidity events are not tracked for this network or DEX."`. PumpSwap XTO dan MUSK: `200` dengan data kosong. PumpSwap `mihao` (dibuat 25 Okt): event pertama 11 Nov, jadi setoran awal tidak tercatat sebagai event. DAMM v2 `1WIN`: 41 add / 9 remove di 50 event terakhir. Bukti: `liq_*.json` |
| `GET /onchain/networks/solana/dexes` | `page` | Semua paid | Statis | `id`, `name` | 40 dex dalam 1 halaman; `page=2` → `400 expected :page in 1..1`. Bukti: `dexes_p1.json`, `dexes_p2.json` |
| `GET /onchain/categories` | `page` (50/halaman), `sort` | Analyst+ | Snapshot | `id`, `name`, `description`, `volume_change_percentage`, `reserve_in_usd`, `fdv_usd`, `h24_volume_usd`, `h24_tx_count` | Ada kategori `pump-fun`, `letsbonkfun-launchpad`, `believeapp-launchpad`, `daosfun-launchpad`, `metadao-launchpad`, `bankr-launchpad`, dll. Bukti: `categories_p1.json`, `categories_p2.json` |
| `GET /onchain/categories/{id}/pools` | `page`, `sort` (default `pool_created_at_desc`), `include` | Analyst+ | Snapshot | sama dengan pool | Tidak ada filter network atau umur. `pump-fun` halaman 100 masih berumur <1 jam, jadi tidak praktis untuk mundur 30–60 hari. `letsbonkfun-launchpad` berisi pool dari banyak dex (meteora, raydium, orca, dll), tidak berisi `raydium-launchlab` di halaman 1. Bukti: `cat_pumpfun_p1.json`, `cat_pumpfun_p100.json`, `cat_bonk_p1.json` |
| `GET /onchain/simple/networks/solana/token_price/{addresses}` | sampai 100 alamat; `include_market_cap`, `mcap_fdv_fallback`, `include_24hr_vol`, `include_24hr_price_change`, `include_total_reserve_in_usd`, `include_inactive_source` | Semua paid (100 alamat butuh Analyst+) | Snapshot | `token_prices`, `market_cap_usd`, `h24_volume_usd`, `h24_price_change_percentage`, `total_reserve_in_usd`, **`last_trade_timestamp`** | `last_trade_timestamp` berguna untuk tahu kapan token terakhir diperdagangkan (sekarang, bukan di T0+30d). Bukti: `simple_price.json` |

---

## 3. Jawaban untuk pertanyaan brief bagian 8 (yang masuk scope)

### 3.1 Daftar pool baru di Solana per waktu pembuatan

**Bisa, lewat megafilter.**

- Filter network: `networks=solana`. Filter waktu buat: `pool_created_hour_min` dan `pool_created_hour_max` (umur dalam jam dari sekarang). Sort: `pool_created_at_desc`.
- Seberapa jauh mundur: `pool_created_hour_min=17520` (2 tahun) masih mengembalikan pool Solana dari 2024-12-11 (`mf_age_17520.json`). 90 hari, 180 hari, dan 1 tahun juga terisi (`mf_age_2160/4320/8760.json`).
- Ukuran halaman 20. Halaman 1, 10, 11, 50, 100, 500, 501, 505, 510, 513, 515, 517, 519 semua terisi; 519 halaman terakhir (16 pool, `2026-10-12T17:48:59Z`). Tidak terlihat batas halaman. Untuk 30–60 hari: ±520 call untuk mengambil semua kandidat.
- **Peringatan cakupan.** Kepadatan per jam (`mf_density_*.json`, 1 halaman per jendela 1 jam):

  | Umur | 20 pool pertama mencakup |
  | --- | --- |
  | 2 jam, 24 jam, 72 jam, 168 jam | 21–33 detik |
  | 360 jam (15 hari) | 24 menit |
  | 720 jam (30 hari) | 41 menit |
  | 1080 jam (45 hari) | hanya 11 pool dalam 1 jam |

  Jadi pool yang berumur lebih dari ±1–2 minggu sebagian besar tidak lagi muncul di megafilter. Yang tersisa masih termasuk banyak pool mati (volume 0, reserve <$1), jadi kriterianya bukan sekadar "masih hidup". Apakah pool yang hilang dari megafilter masih bisa diambil lewat `/pools/{address}` belum terbukti (tidak ada alamat pool yang hilang untuk dites).
- `new_pools` hanya mencakup 48 jam terakhir. `categories/{id}/pools` tidak punya filter umur. Untuk sampling historis, megafilter satu-satunya jalan di scope ini.

### 3.2 Chart harga dan volume dari launch (OHLCV)

**Ya, historis, sampai menit pertama.**

| Pool | T0 | Request | Hasil |
| --- | --- | --- | --- |
| CRAIC (pump-fun, mati) | 2026-10-14T04:36:59Z | `minute`, `before_timestamp=T0+24h`, `limit=1000` | 150 candle, 04:36 s/d 02:55 hari berikutnya (`ohlcv_craic_min1_T24.json`) |
| CRAIC | | `hour`, `before_timestamp=T0+30d` | 168 candle, 2026-10-14T04:00 s/d 2026-11-13T03:00 (`ohlcv_craic_hour_T30d.json`); dengan `include_empty_intervals=true` tepat 720 candle |
| CRAIC | | `second`, `aggregate=30`, `before_timestamp=T0+1h` | 23 candle dari 04:36:30 (`ohlcv_craic_sec30_T1h.json`) |
| CRAIC | | `minute`, `aggregate=15` | 59 candle dari 04:30 (`ohlcv_craic_min15_T24.json`) |
| CRAIC | | `day`, tanpa `before_timestamp` | 31 candle, 2026-10-14 s/d 2026-12-06 (hari tanpa trade dilewati) |
| Goofy (pumpswap, ±45 hari) | 2026-10-27T17:47:52Z | `minute`, T0+24h | 280 candle dari 17:47 (`ohlcv_45d_1_min1.json`) |
| CAKE/USDC (raydium-clmm, ±45 hari) | 2026-10-27T17:32:23Z | sama | 172 candle dari 17:39 |
| fláviobolson (pump-fun, ±45 hari) | 2026-10-27T17:43:00Z | sama | 1 candle (cuma ada trade saat dibuat) |
| CAKE/CAKE (stonkfun) | 2026-10-27T17:27:31Z | sama | 0 candle (tidak pernah ada swap) |
| SPCX (pumpswap, 6 bulan) | 2026-06-14 | `minute`, T0+24h | 93 candle dari menit T0 |
| AIT (raydium, Des 2024) | 2024-12-11T17:45:30Z | `minute`, T0+24h | 102 candle dari 17:45 (`ohlcv_r2024_min1_T24.json`) |
| BITTY bonding curve (sudah graduate) | 2026-10-19 | `hour`, T0+30d | 3 candle, tetap dilayani setelah graduation |

Catatan penting:

- **Selalu kirim `before_timestamp`.** Tanpa itu: `minute` CRAIC hanya mengembalikan 3 candle terakhir, `hour` hanya mundur sampai 2026-10-16 (tidak sampai T0), `day` untuk pool Feb 2026 hanya 183 hari (batas 6 bulan per call, `ohlcv_punch_day.json`).
- 24 jam candle 1 menit = 1440 candle, di atas `limit=1000`. Untuk pool yang ramai butuh 2 call, atau pakai `minute&aggregate=5` (288 candle).
- T0+24h s/d T0+30d dengan `hour` = 720 candle, muat dalam 1 call.
- Setelah pool mati, OHLCV tidak error. Interval tanpa swap tidak dikembalikan (atau diisi close sebelumnya + volume 0 kalau `include_empty_intervals=true`). Pool 2024 yang mati masih punya 1 candle di 2026-12-09 karena ada transaksi kecil (`ohlcv_r2024_hour_latest.json`).
- OHLCV tidak berisi likuiditas, jumlah transaksi, atau jumlah wallet. Hanya harga dan volume USD.

### 3.3 Likuiditas di T0+24h dan T0+30d

**Tidak ada histori likuiditas/reserve di API ini.**

- `reserve_in_usd`, `base_token_balance`, `quote_token_balance`, `locked_liquidity_percentage`, dan `launchpad_details.graduation_percentage` hanya nilai saat ini.
- `liquidity_events` hanya untuk PumpSwap dan Meteora DAMM v2, sejak Mei 2026, dan reserve juga berubah karena setiap swap. Event saja tidak cukup untuk merekonstruksi reserve (setoran migrasi PumpSwap tidak terlihat sebagai `add` pada pool yang dites).
- Nilai reserve sekarang bisa menyesatkan untuk aturan RUG. Contoh dari data:

  | Pool | Kondisi | `reserve_in_usd` sekarang |
  | --- | --- | --- |
  | CRAIC (pump-fun bonding curve, graduation 27,5%, volume 24h 0) | mati | 2275,89 |
  | MUSK (pumpswap, volume 0) | mati | 1328,01 |
  | MEXX (pumpswap 2025, volume $0,11) | mati | 0,0807 |
  | BITTY bonding curve (graduated) | pindah ke pumpswap | 0,0 |

- Proxy yang tersedia secara historis: harga dan volume dari OHLCV, serta jumlah trade, buy/sell, dan wallet unik dari `trades/range`. Untuk outcome T0+30d, gabungan "harga turun >90% dari close T0+24h" + "volume harian di bawah ambang selama 7 hari terakhir" bisa dihitung ulang siapa pun dari OHLCV.
- Ide yang **belum terbukti**: untuk pool constant-product tanpa event likuiditas, reserve sebanding dengan akar harga, jadi reserve historis bisa diperkirakan dari harga. Belum diverifikasi terhadap data apa pun.

### 3.4 Trade (seberapa jauh histori)

- `/trades` dengan `trading_period=30d`: lookback relatif maksimal 30 hari dari sekarang. Tidak bisa melihat T0 untuk pool berumur 30–60 hari.
- `/trades/range`: jendela absolut maksimal 30 hari, boleh kapan saja di masa lalu. Dites untuk 2026-10-14 (CRAIC: 300 + 167 trade, trade paling awal `2026-10-14T04:36:59Z`, sama dengan `pool_created_at`) dan 2024-12-11 (AIT). Satu halaman maksimal 300 trade. Jumlah call per token ≈ jumlah trade 24 jam pertama / 300.

### 3.5 Kategori/launchpad

Bisa dibedakan dari `relationships.dex.data.id`. Daftar dex Solana lengkap (40, 1 halaman): `raydium`, `orca`, `raydium-clmm`, `fluxbeam`, `meteora`, `dexlab`, `daos-fun`, `pumpswap`, `virtuals-solana`, `boop-fun`, `saros-amm`, `meteora-dbc`, `byreal`, `pancakeswap-v3-solana`, `meteora-damm-v2`, `raydium-launchlab`, `pump-fun`, `saros-dlmm`, `wavebreak`, `heaven`, `token-mill`, `defituna`, `moonit`, `humidifi`, `zora`, `bags-fm`, `moonshot`, `clanker-solana`, `printr-v2`, `manifest`, `metadao`, `zerofi`, `easya-kickstart`, `stonkfun`, `letsbonk-fun`, `hadron`, `memefun`, `jup-lend-amm`, `deepswap`, `meteora-dlmm-pro`.

Hasil `dexes=` di megafilter jendela 30–60 hari: `pump-fun`, `pumpswap`, `raydium-launchlab`, `meteora-dbc`, `bags-fm` masing-masing penuh 20 pool di halaman 1. `letsbonk-fun` hanya 2 pool di halaman 1 (`CONK / Bonk`, `MEIMEI / Bonk`). Kenapa sedikit sekali belum terbukti (mungkin launch LetsBonk tercatat sebagai `raydium-launchlab`).

Hubungan bonding curve ↔ pool graduation:
- Pool `pump-fun` punya `launchpad_details.migrated_destination_pool_address` (BITTY: bonding curve `DVbUFSs…` → pumpswap `8EW5WVw…`, `completed_at` 2026-12-11T00:51:56Z, sama dengan `pool_created_at` pool tujuan).
- Arah sebaliknya tidak ada: pool pumpswap punya `launchpad_details: null`.
- Untuk token yang sudah graduate (`mihao`), pool bonding curve-nya tidak ditemukan lewat top pools by token maupun search. Jadi T0 yang benar (pembuatan bonding curve) hanya didapat kalau sampling dimulai dari pool `pump-fun` di megafilter, lalu mengikuti link ke pool tujuan.

---

## 4. Contoh curl

```bash
# Load key tanpa mencetaknya
set -a; . ./.env; set +a
H="x-cg-pro-api-key: $COINGECKO_API_KEY"
B=https://pro-api.coingecko.com/api/v3

# Pool Solana umur 30-60 hari, terbaru dulu, hanya bonding curve pump.fun
curl -s -H "$H" "$B/onchain/pools/megafilter?networks=solana&dexes=pump-fun&pool_created_hour_min=720&pool_created_hour_max=1440&sort=pool_created_at_desc&include=base_token,dex&page=1"

# Detail 50 pool sekaligus (launchpad_details, reserve sekarang, dll)
curl -s -H "$H" "$B/onchain/networks/solana/pools/multi/ADDR1,ADDR2?include=base_token,dex&include_composition=true"

# Candle 5 menit dari launch sampai T0+24h (T0 dalam unix detik)
curl -s -H "$H" "$B/onchain/networks/solana/pools/POOL/ohlcv/minute?aggregate=5&before_timestamp=$((T0+86400))&limit=1000"

# Candle jam T0 s/d T0+30d, interval kosong diisi
curl -s -H "$H" "$B/onchain/networks/solana/pools/POOL/ohlcv/hour?before_timestamp=$((T0+2592000))&limit=1000&include_empty_intervals=true"

# Semua trade 24 jam pertama (ulangi dengan cursor=meta.next_cursor sampai null)
curl -s -H "$H" "$B/onchain/networks/solana/pools/POOL/trades/range?from=2026-10-14T04:00&to=2026-10-15T05:00&per_page=300"

# Event likuiditas (hanya pumpswap / meteora-damm-v2)
curl -s -H "$H" "$B/onchain/networks/solana/pools/POOL/liquidity_events?per_page=50"

# Daftar dex Solana
curl -s -H "$H" "$B/onchain/networks/solana/dexes"
```

Perkiraan biaya per token (dari tes di atas, 1 credit per call): megafilter 1/20 + multi pools 1/50 + OHLCV menit sampai T0+24h 1–2 + OHLCV jam sampai T0+30d 1 + trades range 24 jam pertama ⌈trade/300⌉. Untuk token sepi seperti CRAIC: ±5–6 call per token.

---

## 5. Yang belum terbukti

- Kriteria megafilter "membuang" pool lama dari hasil, dan apakah pool yang tidak muncul lagi masih bisa diambil lewat `/pools/{address}` atau OHLCV.
- Apakah ada batas halaman megafilter di atas 519 untuk jendela yang lebih padat (yang terlihat hanya akhir jendela, bukan batas).
- Kenapa OHLCV `hour` tanpa `before_timestamp` berhenti di 2026-10-16 untuk pool yang dibuat 2026-10-14 (rentang default per timeframe tidak terdokumentasi).
- Apakah `letsbonk-fun` vs `raydium-launchlab` memisahkan LetsBonk dengan benar.
- Kenapa banyak pool `pump-fun` berumur 1–2 hari punya `reserve_in_usd` ±$57–84k dengan `graduation_percentage` 2–15% (`pools_multi_pumpfun.json`). Bisa jadi varian bonding curve baru, belum dicek.
- Apakah `liquidity_events` pernah mencatat setoran awal/migrasi di pool PumpSwap mana pun.
- Rekonstruksi reserve historis dari harga (ide √harga di bagian 3.3).
- `Cache / Update Frequency` di docs tidak terbaca (field kosong di versi markdown).
- Token OHLCV (`/tokens/{token}/ohlcv`) tidak dites; isi di atas hanya dari docs.
- Rate limit per menit untuk megafilter tidak diukur. Latensi yang terlihat 0,4–3,3 s per call.
