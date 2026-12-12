# Riset CoinGecko API: data token, holder, trader, wallet (network `solana`)

Tanggal uji: 12 Des 2026 WIB (jam server API: 11 Des 2026 ~17:45–17:52 UTC). Plan: Analyst (pro-api).
Lingkup: token info/security, top holders, holders chart, top traders, wallet endpoints, liquidity events,
insights/news, WebSocket dan webhooks. Pool/OHLCV/megafilter/trades di-cover agent lain; di sini hanya
dipakai seperlunya untuk mencari sampel dan menguji rekonstruksi holder dari trade.

Semua klaim di bawah berasal dari docs (`docs.coingecko.com/*.md`) dan respons API yang benar-benar dilihat
di sesi ini. Yang belum terlihat ditulis di bagian "Yang belum terbukti". Sekitar 92 panggilan REST + 1 sesi WebSocket 25 detik.

Sampel mentah (sudah dipangkas): `/private/tmp/claude-501/s/820460644228/scratchpad/cg-token/` (sifatnya sementara,
pindahkan kalau mau disimpan).

---

## 1. Ringkasan temuan (tegas)

1. **Semua data holder dan security adalah snapshot terkini, bukan historis.** `tokens/{address}/info`
   (mint/freeze authority, `holders.count`, `distribution_percentage`, `gt_score`, `is_honeypot`,
   `developer_holding_percentage`) dan `top_holders` tidak punya parameter waktu. `holders.last_updated` /
   `last_updated_at` di semua sampel = kemarin/hari ini (2026-12-11). **Tidak boleh dipakai sebagai angka kartu.**
2. **`holders_chart` memang historis, tapi cuma jumlah holder (bukan konsentrasi) dan granularitasnya
   menurun dengan umur.** `days` hanya menerima `7`, `30`, `max` (nilai lain → HTTP 400
   `"Invalid days. Allowed values: 7, 30, max"`). `7` ≈ titik tiap 15 menit (617 titik), `30` = harian,
   `max` = mingguan (label hari Senin). **Untuk token umur ~45 hari, T0+24h hanya bisa didekati dengan satu
   titik mingguan**, dan semantik titik mingguan itu tidak jelas (lihat 4.2). Token non-launchpad yang dirug
   (`RS`) mengembalikan daftar kosong.
3. **Konsentrasi top-10 di T0+24h tidak tersedia dari endpoint holder mana pun.** Satu-satunya jalan lewat
   CoinGecko adalah **rekonstruksi dari trade**: `tokens/{token}/trades/range` historis (window ≤30 hari,
   ada `tx_from_address`, ikut mencakup trade di bonding curve pump.fun). Terbukti jalan untuk token umur
   38 hari, tapi **mahal untuk token ramai**: WOKE butuh >34 halaman × 300 trade untuk ~23,5 jam pertama dan
   belum habis.
4. **Mint/freeze authority di T0+24h tidak bisa dibaca historis dari CoinGecko.** Keempat token sampel
   bernilai `"no"` saat ini. Rekonstruksi waktu pencabutan butuh RPC Solana (jalur C), belum diuji.
5. **`liquidity_events` historis dan sangat berguna untuk RUG**: pada token RS, ada satu event `remove`
   senilai $21.121 pada 23:27:08, ±5,5 menit setelah pool dibuat (23:21:39), dan
   `tx_from_address` = `developer_address` dari token info. Namun pool pumpswap hasil migrasi (WOKE)
   mengembalikan 0 event, jadi setoran awal saat migrasi tampaknya tidak tercatat (belum terbukti penyebabnya).
6. **Wallet trades/transfers historis per window (≤30 hari, default 7 hari)**, jadi bisa dipakai untuk
   "apa yang dilakukan wallet X dalam 24 jam pertama". Wallet PnL dan balances = lifetime/terkini → bocor.
7. **Top traders = agregat seumur hidup token** (PnL, total buy/sell), tanpa parameter waktu → bocor jawaban.
8. **Coin Insights dan News praktis tidak berguna untuk token kecil**: hanya bisa via `coin_id` CoinGecko
   (WOKE/RS tidak punya), JOB kosong, mihao punya 2 insight tertanggal 11 Nov (setelah T0+24h) dan
   isinya menyebut nama dan lonjakan market cap → pasti bocor. News kosong untuk keduanya.
9. **WebSocket (Analyst: 10 socket, 0,1 kredit/respons)** tidak punya channel holder/security, tapi
   **G4 `OnchainNewToken`** terbukti mengalirkan token baru Solana (14 event dalam 25 detik, termasuk
   `launchpad_new` pump.fun dan `launchpad_graduated`). Ini pemicu ideal untuk **jalur B (rekam sendiri)**:
   tangkap token saat lahir, ambil snapshot `info` + `top_holders` tepat di T0+24h.
10. **Rekomendasi untuk field holder/security:** jalur D. Backfill (token 30–60 hari) memakai data yang
    historis saja (trade-derived, liquidity events, holder count mingguan diberi label "perkiraan"), dan
    mulai sekarang rekam snapshot asli lewat G4 + cron di T0+24h.

---

## 2. Sampel yang diuji

| Kode | Token (mint) | Kondisi | Catatan |
| --- | --- | --- | --- |
| JOB | `9Pq7aLAbhDG2tTnS22cm6kuysZVcZpLFE368HWuypump` (DogWifJob) | Hidup. Pool pumpswap dibuat 2026-10-27, reserve ~$186k | `coingecko_coin_id: dogwifjob`, GT verified |
| MIH | `4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump` (ni hao cat) | Hidup. Lulus bonding curve 2026-10-25, 48k holder | `coingecko_coin_id: ni-hao-cat-2` |
| WOKE | `AVxETM6mCa5S5NFpNZrjJRLDUwtoATDvG2EQB6Q9pump` | Mati. Pool pumpswap 2026-11-04, reserve ~$1,5k, volume 24h ~$4 | Pump.fun, lulus 02:23:45 UTC |
| RS | `2w1YqwXPUwau3fWzkRyGvzaSimNrWz939XjNj8Dmoubf` (Rockstar Games) | Rug. Pool pumpswap `EyMx…` reserve $1,29, LP ditarik dev | Bukan mint pump.fun, tanpa kategori |

Sumber sampel: dua panggilan megafilter (`networks=solana`, `pool_created_hour_min/max` 900–1300 jam).

---

## 3. Tabel per endpoint

Semua path di bawah base `https://pro-api.coingecko.com/api/v3`. "Analyst+" = label di endpoint overview.

| Endpoint | Param penting | Plan | Historis / snapshot | Field penting | Catatan (terbukti) |
| --- | --- | --- | --- | --- | --- |
| `/onchain/networks/solana/tokens/{address}/info` | — | Semua paid (tanpa label Analyst+) | **Snapshot** | `gt_score`, `gt_score_details` (pool/transaction/creation/info/holders), `gt_verified`, `categories` (mis. "Pump Fun"), `holders.count`, `holders.distribution_percentage` (`top_10`,`11_20`,`21_40`,`rest`), `holders.last_updated`, `mint_authority`, `freeze_authority`, `is_honeypot`, `developer_address`, `developer_holding_percentage`, `launchpad_details` (`graduation_percentage`, `completed`, `completed_at`, `migrated_destination_pool_address`), `coingecko_coin_id` | `holders.last_updated` = 2026-12-11 untuk semua. `top_10` **termasuk LP**: WOKE `top_10`=95,14% padahal holder #1 adalah LP (87,05%). `is_honeypot`="unknown" di keempat token. JOB: `launchpad_details.completed=false` walau punya pool pumpswap (data tidak konsisten). RS: `holders` null, `launchpad_details` null. `gt_score_details.transaction`=0 untuk WOKE/RS (mencerminkan kondisi sekarang → bocor). |
| `/onchain/networks/solana/tokens/{address}/top_holders` | `holders` (default 10, maks 40 untuk Solana, atau `max`), `include_pnl_details` | Analyst+ (Beta) | **Snapshot** | `rank`, `address`, `label` (mis. "LP"), `amount`, `percentage`, `value`, dan dengan PnL: `average_buy_price_usd`, `total_buy_count`, `total_sell_count`, `unrealized/realized_pnl_*`, `explorer_url`; `last_updated_at` | 40 baris untuk JOB/MIH/WOKE. RS: `{"data":[]}`. Label "LP" membantu mengecualikan pool dari konsentrasi. |
| `/onchain/networks/solana/tokens/{token_address}/holders_chart` | `days` ∈ {`7`,`30`,`max`} saja | Analyst+ (Beta) | **Historis, hanya jumlah holder** | `token_holders_list: [[timestamp, holder_count], …]` | `days=7`: 617–621 titik, jarak ~15 menit. `days=30`: harian, 27 titik (JOB melompati 2026-11-22). `days=max`: mingguan, label Senin, mulai minggu pertama token (JOB 2026-10-26=41, 2026-11-02=1690; MIH 2026-10-19=63; WOKE 2026-11-02=200). `days=14`/`90` → 400. RS: list kosong. |
| `/onchain/networks/solana/tokens/{token_address}/top_traders` | `traders` (maks 50), `sort` (`realized_pnl_usd_desc`, `unrealized_pnl_usd_desc`, `total_buy_usd_desc`, `total_sell_usd_desc`), `include_address_label` | Analyst+ (Beta) | **Agregat seumur hidup** (tanpa param waktu) | `address`, `label`/`name`/`type`, `realized_pnl_usd`, `unrealized_pnl_usd`, `token_balance`, `average_buy/sell_price_usd`, `total_buy/sell_count`, `total_buy/sell_token_amount`, `total_buy/sell_usd` | 50 trader untuk keempat token, termasuk RS. Docs: hanya token dibuat setelah 1 Sep 2023; stablecoin/wSOL tidak didukung. Label kosong (null) di sampel. |
| `/onchain/networks/solana/tokens/{token_address}/trades/range` (punya agent lain, dicek untuk rekonstruksi) | `from`,`to` (wajib, ≤30 hari), `per_page` 1–300, `cursor`, `trade_volume_in_usd_greater_than`, `include_anomalous` | Analyst+ | **Historis** | `pool_address`, `pool_dex`, `block_timestamp`, `tx_hash`, `tx_from_address`, `kind`, `from/to_token_address`, `from/to_token_amount`, `volume_in_usd`, `is_anomalous` | Token 38 hari lalu tetap tersedia. Mencakup trade di pool bonding curve `pump-fun` (WOKE pool `HNd8s73…`, 300 trade antara 02:18:27–02:22:59). WOKE: 10.200 trade / 2.099 wallet unik dalam 34 halaman, rentang 02:52→02:25 hari berikutnya, masih ada `next_cursor`. |
| `/onchain/networks/solana/pools/{pool_address}/liquidity_events` | `kind` (`add`/`remove`), `volume_in_usd_greater_than`, `cursor`, `per_page` 1–50 | Analyst+ | **Historis** | `block_timestamp`, `tx_hash`, `tx_from_address`, `kind`, `base/quote_token_amount`, harga base/quote USD saat event, `volume_in_usd` | RS pool `EyMx…`: 1 `remove` $21.121 pada 2026-11-03T23:27:08Z oleh `8EMVfs…` (= `developer_address`). JOB pool: 1 `add` (11-08) + 1 `remove` (11-09). WOKE pool pumpswap dan pool pumpswap token "Rockstar" lain (`Gdje…`): 0 event. |
| `/onchain/networks/solana/wallets/{address}/trades` | `token`, `from`+`to` (keduanya wajib bersama, ≤30 hari), `include_anomalous`, `cursor`, `per_page` ≤300 | Analyst+ | **Historis per window** | Sama dengan field trade di atas | Tanpa `from/to` default **7 hari terakhir** (cursor yang di-decode: `to-from` = 604.800 s). Window 71 hari → 400 `"window cannot exceed 30 days"`. Early buyer WOKE `6TbD…`: 20 trade WOKE 2026-11-04 ditemukan dengan `from=2026-11-03&to=2026-11-06`; tanpa `from/to` → 0. |
| `/onchain/networks/solana/wallets/{address}/transfers` | `token`, `from`+`to` (≤30 hari), `direction` (`in`/`out`), `cursor`, `per_page` ≤300 | Analyst+ | **Historis per window** | `direction`, `token_address`, `amount`, `amount_raw`, `from_address`, `to_address`, `block_timestamp`, `tx_hash` | Wallet `6TbD…`: 22 transfer WOKE 02:21–02:56. Docs bilang transfer native belum didukung, tapi respons tanpa filter memuat transfer SOL (`token_address` `111…111`). |
| `/onchain/wallets/{address}/pnl` | `networks` (**default `eth,base`**, wajib isi `solana`), `sort`, `page`, `per_page` | Analyst+ | **Seumur hidup** | `total_realized/unrealized_pnl_usd`, `total_tokens`, `token_stats[]` (PnL dan buy/sell per token) | Dev WOKE: semua 0. Trader JOB `AgmL…`: 310.929 token (jelas bot). |
| `/onchain/wallets/{address}/balances` | `networks` (default `eth,base`), `token_type`, `value_usd_min`, `reserve_in_usd_min`, `sort`, `page`, `per_page` | Analyst+ | **Snapshot** | `balances[]` (`balance`, `balance_raw`, `value_usd`, …), `networks[].last_updated_at` | Dev WOKE sekarang hanya 0,00065 SOL. |
| `/insights` | `coin_id`, `from`, `to` (YYYY-MM-DD), `page` ≤20, `per_page` ≤20 | Analyst+ | Historis per tanggal publikasi | `title`, `description`, `related_coin_ids`, `posted_at` | Hanya bisa per `coin_id` CoinGecko. JOB: `[]` (juga dengan `from=2026-10-26&to=2026-10-29`). MIH: 2 insight tanggal 2026-11-11 ("Market Cap Surges…"). |
| `/news` | `coin_id`, `language`, `type`, `page`, `per_page` | Analyst+ | Historis | — | `[]` untuk `dogwifjob` dan `ni-hao-cat-2`. |

---

## 4. Jawaban khusus: apakah konsentrasi holder dan mint/freeze authority di T0+24h bisa direkonstruksi?

### 4.1 Jawaban singkat

| Field kartu | Dari CoinGecko langsung? | Rekonstruksi | Status |
| --- | --- | --- | --- |
| Top-10 holder % di T0+24h | **Tidak** (hanya snapshot) | Dari trade 24 jam pertama (perkiraan) | Teknis bisa, belum divalidasi akurasinya |
| Jumlah holder di T0+24h | Hanya untuk token ≤7 hari (`days=7`, ~15 menit). Token 30–60 hari: titik mingguan | Titik mingguan atau jumlah wallet unik pembeli dari trade | Perkiraan kasar |
| Mint / freeze authority di T0+24h | **Tidak** (hanya status sekarang) | RPC Solana (riwayat instruksi `SetAuthority` pada mint) | Belum diuji |
| Dev menarik LP sebelum T0+24h | **Ya** (`liquidity_events` + `developer_address`) | — | Terbukti pada RS |
| Dev/early buyer menjual sebelum T0+24h | **Ya** (`wallets/{dev}/trades` dan `/transfers` dengan `from/to`) | — | Endpoint terbukti; dev WOKE tidak punya trade di window itu |
| Launchpad | `categories` "Pump Fun", pool `pump-fun` di `tokens/{a}/pools`, `launchpad_details.completed_at` | — | Terbukti, tapi `launchpad_details` JOB tidak konsisten |

### 4.2 Detail holder count (holders_chart)

- `days=max` memberi titik mingguan berlabel Senin 00:00 UTC. Nilainya tidak jelas mewakili kapan:
  untuk JOB dan MIH, titik minggu 2026-11-09 sama persis dengan titik harian 2026-11-14 (2078 dan 32751),
  sedangkan titik 11-16, 11-23, 11-30, 12-07 sama dengan nilai harian hari Senin itu. WOKE minggu pertama
  (2026-11-02) = 200 holder, padahal trade hari pertama melibatkan ≥2.099 wallet unik.
  Kesimpulan: **jangan tampilkan titik mingguan sebagai "holder di 24 jam"**. Paling jauh bisa ditulis
  "holder di minggu pertama (perkiraan)".
- Untuk token yang kita rekam sendiri sejak lahir, `days=7` (~15 menit) cukup untuk mengambil holder count
  tepat di T0+24h, asal diambil sebelum token berumur 7 hari.

### 4.3 Alternatif untuk konsentrasi top-10

1. **Trade-derived (CoinGecko saja).** Tarik `tokens/{token}/trades/range` dari T0 (bonding curve) sampai
   T0+24h, hitung net beli per `tx_from_address` (buy `to_token_amount` − sell `from_token_amount`),
   bagi dengan supply (pump.fun 1 miliar, perlu dicek per token). Pool/LP otomatis tidak ikut karena yang
   dihitung adalah wallet pengirim transaksi.
   - Kekurangan: transfer non-trade (dev membagi ke wallet lain, bundler) tidak terlihat; `tx_from_address`
     bisa router/bot, bukan pemilik akhir; token yang dibuat tanpa beli lewat pool tidak terhitung.
   - Tambalan: untuk 10–20 wallet teratas, panggil `wallets/{w}/transfers?token=…&from=T0&to=T0+24h`
     untuk menangkap transfer masuk/keluar.
   - Biaya: token sepi mungkin 1–3 panggilan; token ramai seperti WOKE >34 panggilan (300 trade/halaman)
     dan masih belum selesai. Pakai `trade_volume_in_usd_greater_than` untuk memotong debu bisa mengurangi
     halaman, tapi mengurangi akurasi (belum diuji).
2. **Onchain RPC (jalur C).** Rekonstruksi saldo token account di slot T0+24h (mis. lewat Helius/indexer
   historis). Paling akurat, paling rumit. Belum diuji di sesi ini.
3. **Rekam sendiri (jalur B).** G4 `OnchainNewToken` → simpan mint+pool → di T0+24h panggil `info` dan
   `top_holders?holders=40` → simpan. Ini satu-satunya cara mendapat `distribution_percentage`, `top_holders`
   (dengan label LP), mint/freeze, dan `gt_score` yang benar-benar berlaku di T0+24h. Biaya ±2 panggilan per
   token. Kelemahan: dataset hanya berisi token yang lahir sejak pipeline jalan, dan horizon 30 hari baru
   selesai ±30 hari kemudian (horizon 7 hari lebih realistis untuk hackathon).

### 4.4 Mint/freeze authority

- CoinGecko hanya memberi status sekarang (`"no"` untuk JOB, MIH, WOKE, RS).
- Logika yang bisa dipakai (dari aturan SPL Token, **tidak diuji di sesi ini**): authority yang sudah diset
  ke None tidak bisa diaktifkan lagi. Jadi kalau sekarang `"yes"`, berarti di T0+24h juga `"yes"`. Kalau
  sekarang `"no"`, kita tidak tahu kapan dicabut tanpa RPC.
- Untuk token pump.fun, status ini kemungkinan seragam `"no"` sehingga sinyalnya lemah untuk game. Belum
  dibuktikan pada sampel besar.

---

## 5. Yang aman dipakai Detective (tidak bocor)

Aman = dihitung hanya dari event dengan `block_timestamp` ≤ T0+24h, atau atribut statis yang tidak berubah
karena hasil akhir.

| Sinyal | Sumber | Catatan |
| --- | --- | --- |
| Jumlah trade, buy/sell, wallet unik dalam 24 jam pertama | `tokens/{t}/trades/range` (from=T0, to=T0+24h) | Simpan di DB, sertakan link sumber |
| Pembeli terbesar dan perkiraan konsentrasi top-10 dari net beli | Turunan dari trade di atas | Wajib diberi label "perkiraan dari trade" |
| Dev menarik likuiditas sebelum T0+24h | `pools/{p}/liquidity_events` dengan `block_timestamp` ≤ T0+24h, cocokkan `tx_from_address` dengan `developer_address` | Sinyal RUG paling kuat yang terlihat di sesi ini |
| Dev/early buyer jual dalam 24 jam | `wallets/{w}/trades?token=…&from=…&to=…` | Window ≤30 hari |
| Aktivitas dev sebelum launch (mis. jumlah token yang ia trade 30 hari sebelum T0) | `wallets/{dev}/trades?from=T0-30d&to=T0` | Belum diuji untuk pola "serial launcher" |
| Launchpad dan waktu lulus bonding curve | `categories`, pool `pump-fun` di `tokens/{t}/pools`, `launchpad_details.completed_at` (tampilkan hanya jika ≤ T0+24h) | `completed_at` adalah timestamp, bisa dibandingkan |
| Umur pool, waktu antara launch dan graduation | `pool_created_at` + `completed_at` | — |

**Jangan dipakai di kartu atau Detective (bocor):** `holders.count`, `distribution_percentage`,
`top_holders`, `developer_holding_percentage`, `gt_score`/`gt_score_details` (WOKE dan RS punya
`transaction`=0 karena mati), `is_honeypot` sekarang, `top_traders` (PnL seumur hidup), `wallets/{w}/pnl`
dan `/balances`, insights/news (menyebut nama dan pergerakan setelah T0+24h). Semua ini boleh dipakai
di layar **reveal** saja.

Hati-hati juga: T0 untuk token pump.fun sebaiknya = pembuatan pool bonding curve (`pump-fun`), bukan pool
pumpswap. Contoh MIH: holder chart mulai 2026-10-19, sedangkan migrasi ke pumpswap 2026-10-25.

---

## 6. WebSocket dan webhooks

Endpoint: `wss://stream.coingecko.com/v1?x_cg_pro_api_key=…`. Plan (halaman Data Delivery Methods):
Analyst ke atas = **10 socket**, WebSocket **0,1 kredit per respons**; webhooks **5 endpoint**, **10 kredit per event**.

| Channel | Kode | Isi | Relevansi |
| --- | --- | --- | --- |
| CGSimplePrice | C1 | Harga coin CoinGecko | Rendah |
| OnchainSimpleTokenPrice | G1 | Harga token by address | Rendah (data live) |
| OnchainTrade | G2 | Trade per pool: `tx`, `txf` (pengirim), `ty`, jumlah, `vo`, harga | Bisa untuk merekam trade sendiri sejak lahir |
| OnchainOHLCV | G3 | Candle live per pool | Rendah (OHLCV historis ada di REST) |
| OnchainNewToken | G4 (Analyst+) | `launchpad_new`, `launchpad_graduated`, `dex_new`: `ta`, `tn`, `tsy`, `pa`, `fpa`, `t` | **Tinggi**: pemicu jalur B |
| OnchainPoolStats | G5 | Statistik bergulir m5…h24: buys, sells, buyers, sellers, buy/sell volume | Sedang: bisa simpan snapshot di T0+24h |

Uji nyata 25 detik (filter `network_ids:["solana"]` + G5 untuk pool JOB): terhubung, `confirm_subscription`,
14 event G4 (10 `launchpad_new`, 2 `launchpad_graduated`, 2 `dex_new`) dan 2 pesan G5. Laju G4 di Solana
sekitar 0,5 event/detik pada saat uji, jadi menyaring semua token akan memakan kredit (0,1 per respons)
dan butuh penyaringan sendiri. Docs: spam/NSFW tidak difilter.

Tidak ada channel holder, security, atau liquidity event.

**Webhooks:** event yang ada `cg.coin.info.updated`, `cg.coin.price.moved` (top 100), `cg.coin.listed`,
`cg.coin.exchange.added`, `cg.insight.published`, `cg.news.published`. Tidak ada event onchain untuk token
pump.fun. **Tidak relevan** untuk game ini.

---

## 7. Contoh curl

```bash
set -a; . ./.env; set +a   # COINGECKO_API_KEY, jangan di-echo
H="x-cg-pro-api-key: $COINGECKO_API_KEY"
B=https://pro-api.coingecko.com/api/v3
T=AVxETM6mCa5S5NFpNZrjJRLDUwtoATDvG2EQB6Q9pump

# Token info / security (snapshot)
curl -s -H "$H" "$B/onchain/networks/solana/tokens/$T/info"

# Top holders (snapshot, maks 40 di Solana)
curl -s -H "$H" "$B/onchain/networks/solana/tokens/$T/top_holders?holders=40&include_pnl_details=true"

# Holder count historis (days hanya 7 | 30 | max)
curl -s -H "$H" "$B/onchain/networks/solana/tokens/$T/holders_chart?days=max"

# Top traders (agregat seumur hidup)
curl -s -H "$H" "$B/onchain/networks/solana/tokens/$T/top_traders?traders=50&sort=total_buy_usd_desc&include_address_label=true"

# Trade 24 jam pertama untuk rekonstruksi konsentrasi (ulang dengan &cursor=<meta.next_cursor>)
curl -s -H "$H" "$B/onchain/networks/solana/tokens/$T/trades/range?from=2026-11-04T02:00&to=2026-11-05T02:30&per_page=300"

# Liquidity events (add/remove) sebuah pool
curl -s -H "$H" "$B/onchain/networks/solana/pools/EyMxupxL8XUBKK7MutyZSsTsvwVVXuMqTsKenWTLGvvW/liquidity_events?per_page=50"

# Wallet trades / transfers untuk satu token dalam window (from+to wajib, <=30 hari; default 7 hari terakhir)
W=6TbDFs2dkHETrRWVbheiC11bwg7EWLDgszsCADF1ML1b
curl -s -H "$H" "$B/onchain/networks/solana/wallets/$W/trades?token=$T&from=2026-11-03&to=2026-11-06"
curl -s -H "$H" "$B/onchain/networks/solana/wallets/$W/transfers?token=$T&from=2026-11-03&to=2026-11-06"

# Wallet PnL / balances (networks default eth,base: wajib isi solana)
curl -s -H "$H" "$B/onchain/wallets/$W/pnl?networks=solana"
curl -s -H "$H" "$B/onchain/wallets/$W/balances?networks=solana"

# Insights / news (hanya per coin_id CoinGecko)
curl -s -H "$H" "$B/insights?coin_id=ni-hao-cat-2&per_page=20"
curl -s -H "$H" "$B/news?coin_id=ni-hao-cat-2&per_page=20"
```

WebSocket (Node 22+, key dari env, jangan di-log):

```js
const ws = new WebSocket(`wss://stream.coingecko.com/v1?x_cg_pro_api_key=${process.env.COINGECKO_API_KEY}`);
const id = JSON.stringify({ channel: "OnchainNewToken" });
ws.onopen = () => {
  ws.send(JSON.stringify({ command: "subscribe", identifier: id }));
  setTimeout(() => ws.send(JSON.stringify({ command: "message", identifier: id,
    data: JSON.stringify({ network_ids: ["solana"], event_types: ["launchpad_new"], action: "set_filter" }) })), 1000);
};
ws.onmessage = (e) => console.log(String(e.data));
```

---

## 8. Yang belum terbukti

- Akurasi konsentrasi top-10 hasil rekonstruksi trade dibanding kondisi onchain sebenarnya di T0+24h
  (belum ada pembanding, dan rekonstruksi WOKE belum selesai karena biaya halaman).
- Jumlah panggilan rata-rata per token untuk trade 24 jam pertama di sampel besar (baru dua token: WOKE >34
  halaman, RS >1 halaman).
- Arti pasti titik mingguan `holders_chart?days=max` (awal minggu, akhir minggu, atau nilai harian terdekat).
- Kenapa pool pumpswap hasil migrasi (WOKE, `Gdje…`) tidak punya liquidity event `add` sama sekali.
- Kapan mint/freeze authority dicabut untuk token pump.fun; belum ada uji RPC. Klaim "authority yang sudah
  None tidak bisa diaktifkan lagi" berasal dari aturan SPL Token, bukan dari data CoinGecko.
- Apakah `is_honeypot` pernah bernilai selain "unknown" untuk token Solana (keempat sampel "unknown").
- Default dan batas `from` terjauh untuk wallet trades/transfers (yang terbukti: default 7 hari, maks window
  30 hari, data 38 hari lalu masih ada).
- Rate kredit nyata G4 untuk seluruh Solana dalam sehari (baru 25 detik).
- `launchpad_details` JOB `completed=false` padahal punya pool pumpswap: bug data atau JOB memang tidak
  lewat migrasi pump.fun biasa? Belum dicek.
- Apakah `checks` dan filter holder di megafilter (`holder_count_*`, `top_10_holders_percentage_*`) juga
  snapshot terkini (dugaan kuat ya, karena field sumbernya snapshot; tidak diuji).
