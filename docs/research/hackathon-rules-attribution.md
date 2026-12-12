# Riset: aturan hackathon Long Tail, atribusi CoinGecko, terms data, Builder Kit, setup AI, kompetitor

Dicek 12 Des 2026. Semua isi di bawah berasal dari halaman yang benar-benar dibaca pada sesi ini (lihat bagian Sumber).
Yang tidak bisa diverifikasi ditandai **belum terbukti**.

---

## 0. Ringkasan (baca ini dulu)

1. **URGENT: form klaim Analyst key ditutup 12 Des 2026, 23:59 UTC (13 Des 06:59 WIB), yaitu HARI INI.**
   Form: https://tally.so/r/4arjxO. Form meminta profil Superteam Earn, jadi daftar di Earn dulu. Kalau belum diisi, isi sekarang.
2. **Risiko besar untuk mode Arena:** API Terms CoinGecko melarang memakai API "for or to promote gambling". Pool USDC
   parimutuel atas tebakan bisa dibaca sebagai taruhan. Rekomendasi: Practice (poin, gratis) sebagai produk utama;
   Arena tanpa uang (stake poin/reputasi) atau, kalau tetap pakai USDC, tanya dulu ke CoinGecko/Telegram builders. Lihat bagian 4.
3. **Caching bertentangan dengan brief bagian 8** ("simpan sekali saja"). Terms: CoinGecko "tidak mendorong" caching;
   kalau harus, **refresh cache minimal tiap 24 jam**, enkripsi data tersimpan, dan hapus semua data kalau akses dicabut. Lihat bagian 4.
4. **Atribusi:** data onchain (pool, OHLCV, holders, token info) mengikuti aturan GeckoTerminal; API Terms mewajibkan teks
   "Powered by Coingecko" yang menonjol, font minimal 10. Spesifikasi siap pakai di bagian 3.
5. **Builder Kit:** recipe Consumer "Wallet interface" sudah punya safety badge (GT Score, mint/freeze authority, top 10 holders,
   honeypot), dan recipe Trading punya gate rug yang mirip. Jangan menampilkan "safety badge/skor risiko token" sebagai inti;
   inti kita adalah snapshot historis T0+24 jam, tebakan, dan reveal outcome. Lihat bagian 5.
6. **Diferensiasi:** tidak ditemukan game Solana "tebak token ini rug atau tidak" berbasis token historis asli. Yang ada:
   rug checker (RugCheck dkk.), swipe-to-trade (Swipe.fun, Slide.fun), game chart umum (Bull or Bear), Rug.fun (Base, game
   likuiditas, bukan prediksi). Lihat bagian 7.

---

## 1. Aturan hackathon (halaman hackathon + listing Consumer)

| Item | Isi (dari halaman) |
| --- | --- |
| Build window | 1–15 Des 2026. Submit sebelum 15 Des, 23:59 UTC. Hasil 22 Des |
| Total | $31.250 USDC + plan API senilai $90.432 + 8 Seeker, 5 track, 25 pemenang |
| Hadiah Consumer | 1st $3.000 USDC, 2nd $2.000, 3rd $1.250 (masing-masing + Lite plan 1 tahun, $5.988). 4th–5th: Analyst plan 1 tahun ($1.548), tanpa USDC |
| Akses API | Analyst gratis sampai 31 Des (500k calls, 500 RPM, megafilter, WebSocket). **Klaim lewat form paling lambat 12 Des 23:59 UTC** |
| Webhook | Tidak termasuk. Email support@coingecko.com, subjek "[Hackathon] Webhook access" |
| Eligibility | Individu/tim global, tunduk pada terms Earn dan daftar negara yang dikecualikan CoinGecko. AI boleh membantu, tapi **orang sungguhan harus pemilik entry dan penerima hadiah** |
| Proyek lama | Hanya kerja baru sejak 1 Des; kalau memperluas proyek lama, README harus jelaskan persis apa yang baru |
| Track | Satu proyek satu track; satu tim boleh beberapa track dengan proyek berbeda |
| Data | CoinGecko API harus inti produk; API/data lain boleh |
| Solana | Wajib: data onchain Solana, atau user connect wallet, sign transaksi, bayar, atau pakai program Solana |
| Key | Jangan commit API key. Key bocor atau hasil palsu = gugur |
| Lens Consumer | "could someone new to crypto use it without help?" |
| Pemilihan track (FAQ listing) | Native Android -> Seeker; inti berupa agent -> AI Agents; alat trading/kelola uang -> Trading; orang terutama membaca output -> Analytics; orang terutama memakai untuk melakukan sesuatu -> Consumer. Game latihan kita cocok di Consumer |

**Kriteria juri:** Usefulness; CoinGecko data at work; Execution (juri bisa run dari README); Solana integration; Design and demo (cerita 3 menit).

**Tidak dipertimbangkan:** slide/mockup/video konsep tanpa build jalan; menyebut CoinGecko tanpa pakai API secara berarti;
template/starter/Builder Kit recipe "with a new skin and little else"; key bocor, hasil palsu, satu proyek di beberapa track.

**Syarat akses key (Analyst gratis):** hanya untuk proyek hackathon sendiri; jangan dibagi, dijual, dipublikasikan, atau dipakai
menjual ulang data; jangan minta banyak key atau mengakali rate limit; bisa dicabut kapan saja; berakhir 31 Des 2026.

**FAQ halaman hackathon (dibuka satu per satu di browser):** Why Long Tail (aset di luar top 100); Who can take part (lihat atas);
What API access (lihat atas); More than one track (ya, proyek berbeda); Built before (hanya kerja baru, jelaskan di README);
Starter code (Builder Kit); Help (Telegram builders https://t.me/+uEoXo_kXpe84NjM9, docs, support@coingecko.com).

---

## 2. Checklist submission final (gabungan brief bagian 16 + halaman resmi)

**Sebelum build berlanjut**
- [ ] **Form Analyst key diisi sebelum 12 Des 23:59 UTC** (https://tally.so/r/4arjxO), profil Earn sudah ada
- [ ] Putuskan nasib Arena USDC terkait larangan gambling di API Terms (bagian 4)
- [ ] Putuskan kebijakan cache sesuai terms (refresh <= 24 jam, enkripsi) atau tanya CoinGecko (bagian 4)

**Produk**
- [ ] App live; satu ronde lengkap jalan: kartu -> tebak -> reveal -> kartu edukasi (dan payout kalau Arena jadi)
- [ ] Solana dipakai secara berarti: commit-reveal onchain + sign tebakan dengan wallet
- [ ] Data CoinGecko inti (kalau API dicabut, game tidak jalan); semua panggilan lewat server, key tidak di client bundle
- [ ] Atribusi CoinGecko/GeckoTerminal di setiap layar yang menampilkan data, dekat datanya (bagian 3)
- [ ] Link atribusi di kartu **tidak** mengarah ke halaman token spesifik sebelum reveal (membocorkan identitas)
- [ ] Tidak ada klaim "partner/endorsed by CoinGecko" di UI, README, video, atau post X
- [ ] Disclaimer: bukan nasihat keuangan, data apa adanya, CoinGecko tidak bertanggung jawab (diminta API Terms untuk user agreement)
- [ ] Halaman Terms + Privacy Policy sederhana untuk app (API Terms bagian "User Agreement for your Products") **belum terbukti wajib untuk juri, tapi diminta terms**

**Repo**
- [ ] Repo GitHub publik, tanpa API key/secret (cek history git juga)
- [ ] `.env.example` lengkap tanpa nilai asli (COINGECKO_API_KEY, key AI, RPC, dsb.)
- [ ] README: setup steps; "How Coingecko API is used" (daftar endpoint + untuk apa); "How Solana is used"; aturan RUG/RUN;
      2–4 screenshot/GIF; (kalau ada kode lama) apa yang dibangun sejak 1 Des
- [ ] Juri bisa menjalankan dari README
- [ ] Dokumen lain (deck, docs) taruh di repo

**Demo dan submit**
- [ ] Video demo maks 3 menit (YouTube, Loom, atau X), bisa dilihat siapa pun dengan link (cerita John: kena rug lalu belajar)
- [ ] Build in public di X, tag @coingecko_api dan @superteam
- [ ] Submit di Superteam Earn, track Consumer Apps, sebelum 15 Des 2026 23:59 UTC (16 Des 06:59 WIB); link app live + repo + video

---

## 3. Spesifikasi atribusi

### Yang tertulis di sumber

**Attribution guide (brand.coingecko.com):**
- *Price & market data via CoinGecko*, pilihan teks: "Data provided by Coingecko", "Price data by Coingecko", "Source: Coingecko"
  (link https://www.coingecko.com), atau "Powered by Coingecko API" (link https://www.coingecko.com/en/api/).
  Untuk logo: tambahkan teks "Data powered by" atau "Price data provided by" di samping logo.
- *On-chain data via GeckoTerminal* ("When displaying on-chain data from GeckoTerminal or Coingecko API"), pilihan teks:
  "On-chain data provided by GeckoTerminal", "Powered by GeckoTerminal", "Source: GeckoTerminal"
  (link https://www.geckoterminal.com), atau "Powered by Coingecko API" (link https://www.coingecko.com/en/api/).
  Untuk logo GeckoTerminal: link ke https://www.geckoterminal.com, teks "On-chain data powered by" atau "On-chain data provided by".
- Catatan: kalimat target link logo CoinGecko di halaman itu kosong ("hyperlink to or ."); targetnya tidak tertulis. Pakai URL dari
  opsi teks di atas.
- Do's: letakkan di lokasi terlihat, **dekat data (di atas atau di bawah dataset)**; pakai logo resmi; UTM opsional
  `?utm_source=[projectname]&utm_medium=referral`.
- Don'ts: jangan ubah logo; jangan sembunyikan atribusi; jangan atribusikan data provider lain ke CoinGecko; jangan klaim
  partner/kolaborasi/endorse ("We partner with Coingecko", "Coingecko is our official data partner", dsb.); jangan berlebihan
  (cukup minimal dan jelas).
- Logo: **jangan unduh gambar contoh**; ambil SVG/PNG dari Brand Kit. Zip logo (CG + GT):
  https://3936590801-files.gitbook.io/~/files/v0/b/gitbook-x-prod.appspot.com/o/spaces%2FuBDUa2ODcAkHHV15nEGc%2Fuploads%2FwxPh8w7T5qZabdC5qb0i%2FCG-GT%20Logos.zip?alt=media&token=57828ee9-0a87-4598-92a1-7a580f0f861b
  (dari https://brand.coingecko.com/resources/brand-kit). Isi zip (varian dark/light) **belum dicek**: belum diunduh sesi ini.
  Gambar contoh di guide menampilkan beberapa varian, tapi nama file/varian resmi belum terbukti.

**API Terms (versi 5 Sept 2025), bagian Scope of Use:** wajib "displaying prominently the message “Powered by Coingecko” in a
legible font ... no smaller than font size 10", plus mengikuti attribution guide.

**Builder Kit:** "Show 'Data by Coingecko API' wherever the data appears". Kode recipe consumer-wallet (app.js) juga membuat link per
token ke `https://www.geckoterminal.com/{network}/tokens/{address}`.

### Usulan untuk game kita

Semua data kartu adalah data onchain (pool, OHLCV, holders, token info), jadi pakai baris GeckoTerminal dan tambahkan
"Powered by Coingecko API" agar sekaligus memenuhi kalimat wajib di API Terms.

Komponen `<DataAttribution />` (spec, bukan kode final):

| Prop | Tipe | Default | Catatan |
| --- | --- | --- | --- |
| `variant` | `"onchain" \| "market"` | `"onchain"` | onchain: GeckoTerminal; market: CoinGecko |
| `theme` | `"dark" \| "light"` | ikut tema app | pilih file logo yang sesuai dari Brand Kit zip |
| `compact` | `boolean` | `false` | compact = teks saja (untuk kartu kecil), tetap >= 10px |
| `utmSource` | `string` | nama project final | ditambahkan ke semua link |

Render (variant onchain):
```tsx
<p className="text-[11px] leading-4 text-muted-foreground">   {/* >= 10px, font sans (Inter) */}
  On-chain data provided by{" "}
  <a href="https://www.geckoterminal.com/?utm_source={utmSource}&utm_medium=referral"
     target="_blank" rel="noopener noreferrer">
    {/* <img src="/brand/geckoterminal-{theme}.svg" alt="GeckoTerminal" height={14} /> logo resmi tanpa diubah */}
    GeckoTerminal
  </a>
  {" · "}
  <a href="https://www.coingecko.com/en/api/?utm_source={utmSource}&utm_medium=referral"
     target="_blank" rel="noopener noreferrer">Powered by Coingecko API</a>
</p>
```
Aturan penempatan:
- Tepat di bawah chart/angka di setiap kartu token, layar reveal, halaman Detective, dan share card (gambar X yang memuat data).
- Satu baris per layar/section, jangan diulang di setiap angka.
- **Anti-bocor:** sebelum reveal, link selalu ke halaman umum GeckoTerminal, bukan `/{network}/tokens/{address}`. Link ke halaman
  token boleh muncul setelah reveal (seperti pola recipe wallet).
- Ejaan: halaman resmi sekarang menulis "Coingecko" (g kecil) secara konsisten; ikuti itu di teks atribusi.
- Jangan pakai kata "partner", "official", "together with" di UI, README, pitch, atau post X.

---

## 4. CoinGecko API Terms yang relevan (versi 5 Sept 2025)

### Caching dan penyimpanan (bagian "Data Caching and Storage")
Ringkasan isinya:
- CoinGecko **tidak mendorong** caching/penyimpanan data. Kalau harus: **refresh cache minimal tiap 24 jam**; pakai enkripsi kuat
  dan pengamanan lain untuk data tersimpan.
- Kalau user minta data mereka dihapus, hapus segera.
- Kalau akses API dihentikan (alasan apa pun), **hapus permanen semua data** yang tersimpan, tanpa salinan.
- Selain yang diizinkan terms, tidak boleh menduplikasi, menyimpan, **menurunkan (derive)**, atau menerjemahkan Data.
- Akses hackathon berakhir 31 Des 2026. Apakah itu dihitung "terminasi" yang mewajibkan penghapusan dataset **belum terbukti**.

Dampak ke brief:
- Brief bagian 8 ("data historis yang sudah selesai tidak berubah, simpan sekali saja") **tidak sesuai terms apa adanya**.
- Opsi patuh: (a) cron refresh dataset aktif tiap <= 24 jam (hitung kuota: misal 300 token x ~3 call = ~900 call/hari, jauh di bawah
  500k/bulan, tapi angka call per token harus dihitung ulang dari desain pipeline); (b) enkripsi at rest (cek setting DB yang dipakai);
  (c) simpan hanya yang perlu untuk ronde aktif; (d) tulis kebijakan ini di README.
- Label RUG/RUN adalah turunan data. Larangan "derive" bisa dibaca luas. **Saran: tanyakan ke Telegram builders/support CoinGecko**
  apakah menyimpan snapshot historis dan label turunan untuk game diperbolehkan selama hackathon. Jangan berasumsi.
- Catatan dari changelog docs: endpoint onchain punya edge cache 10 detik; respons dari cache tidak menambah kredit.

### Larangan yang menyentuh desain produk
- **Gambling:** tidak boleh "use the Coingecko API for or to promote gambling". Arena dengan entry USDC dan payout ke yang menebak benar
  berisiko dianggap judi (brief bagian 15 juga sudah mencatat risiko legal). Rekomendasi: jadikan Practice (poin) jalur utama dan demo;
  Arena pakai poin/stake non-moneter, atau minta klarifikasi tertulis sebelum memakai USDC.
- Tidak boleh menjual, sub-lisensi, mendistribusikan ulang, atau sindikasi akses API. Boleh mengenakan biaya untuk produk sendiri.
- Data CoinGecko tidak boleh dipakai di iklan atau untuk targeting iklan.
- Tidak boleh pernyataan publik tentang CoinGecko tanpa izin tertulis, dan tidak boleh memakai brand seolah di-endorse.
  (Hackathon sendiri meminta tag @coingecko_api; cukup sebut "built with Coingecko API", hindari klaim kemitraan.)
- Rate limit dan kuota bulanan tidak boleh diakali.
- Produk untuk orang lain harus punya user agreement + privacy policy yang: menyebut CoinGecko API milik CoinGecko, membebaskan CoinGecko
  dari tanggung jawab, dan memuat disclaimer volatilitas/risiko crypto. Untuk app hackathon: halaman Terms pendek sudah cukup memenuhi
  semangatnya (**cukup atau tidaknya untuk juri belum terbukti**).
- Data bersifat informasi umum, bukan nasihat investasi. Tampilkan disclaimer di app.
- Regional: API Terms melarang pengguna dari negara di daftar excluded countries (https://landing.coingecko.com/excluded-countries/).
  Indonesia ada di daftar atau tidak **belum dicek** sesi ini; cek sebelum submit.

---

## 5. Long Tail Builder Kit

- Situs: https://faint-thicket-5vqq.here.now/ (KIT.md untuk agent: https://faint-thicket-5vqq.here.now/KIT.md)
- Source: https://github.com/cg-growth/content/tree/main/hackathon-kits/long-tail-builder-kit
- Empat recipe: Consumer (Wallet interface), AI Agents (24/7 market agent), Trading (Screener with a decision log), Analytics
  (Tokenized stocks on Solana). Setiap recipe punya toggle "Show the API" dan `xray.json` yang memetakan elemen UI ke endpoint.
- Pola dev: panggilan CoinGecko lewat proxy `/api/cg/*` (dev server menyuntik `COINGECKO_API_KEY` dari `.env`), fallback ke data sampel
  kalau gagal dan halaman memberi tahu user.

### Recipe Consumer: Wallet interface
Tempel alamat Solana/EVM atau connect Phantom (read-only, tidak pernah sign): total nilai, alokasi, holdings, PnL per token,
**safety badge per token**, tokenized stocks ditandai, chart 7 hari.

| Elemen | Endpoint |
| --- | --- |
| Holdings, nilai, harga, 24h, likuiditas | `GET /onchain/wallets/{address}/balances?networks=solana` |
| Logo, top pool (<= 30 token/call) | `GET /onchain/networks/{network}/tokens/multi/{addresses}` |
| PnL per token | `GET /onchain/wallets/{address}/pnl?networks=solana&per_page=300` |
| Safety badge (GT Score, mint/freeze authority, distribusi holder, honeypot) | `GET /onchain/networks/{network}/tokens/{address}/info` |
| Tokenized stocks/gold | `GET /rwas/issuers/list`, `GET /rwas/issuers/{id}` |
| Chart 7 hari | `GET /onchain/networks/{network}/tokens/{address}/ohlcv/hour?aggregate=4&limit=42` |

Ambang recipe (bukan field CoinGecko): GT Score 70+ hijau, 40–69 kuning, <40 merah; likuiditas < $10K tidak dihitung ke total.

### Recipe yang overlap dengan ide kita: Trading "Screener with a decision log"
Screen token Solana, cek security dan smart money, skor 0–100, log Buy/Watch/Avoid + alert Telegram.

| Endpoint | Dipakai untuk |
| --- | --- |
| `GET /onchain/pools/megafilter` | Screen pool Solana (likuiditas, volume, umur, `checks=good_gt_score`); momentum m5–h24 |
| `GET /onchain/networks/solana/tokens/{address}/info` | Security: GT Score, authority, holders, top 10, dev holding |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | Top 10 share tanpa LP |
| `GET /onchain/networks/solana/tokens/{address}/top_traders` | Smart money (token dibuat setelah 1 Sep 2023) |
| `GET /onchain/wallets/{address}/pnl` | Label wallet smart money |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Top pool (lane saham) |
| `GET /rwas/issuers/{id}`, `GET /coins/markets` | Lane tokenized stocks |

Gate "Avoid" token di recipe ini: mint atau freeze authority aktif, honeypot, top 10 > 60% tanpa LP, dev holding > 20%.
Catatan recipe: `no_honeypot` tidak didukung di Solana untuk megafilter.

Juga relevan dari changelog docs (Agustus 2025): data launchpad Solana tersedia dengan DEX ID `pump-fun`, `meteora-dbc`,
`raydium-launchlab` (LetsBonk), `boop-fun`; megafilter mendukung `sort=pool_created_at_desc` dan filter `dexes=`. OHLCV onchain
mendukung granularitas sampai 1 detik. Ketersediaan histori (seberapa jauh ke belakang) **belum diuji**; itu tugas `docs/data-research.md`.

### Jangan ditiru (supaya tidak terbaca "recipe with a new skin")
- Jangan jadikan **"safety badge / skor risiko token saat ini"** (GT Score + authority + top 10 + honeypot dengan warna hijau/kuning/merah)
  sebagai fitur inti atau tampilan kartu. Itu persis recipe Wallet dan Trading. Di game kita, sinyal itu harus berupa **snapshot T0+24 jam**
  yang ditebak pemain, bukan badge "aman/tidak aman" hari ini.
- Jangan pakai ambang recipe (GT 70/40, top 10 > 60%, dev > 20%, $10K likuiditas) sebagai aturan RUG/RUN atau "peluang". Aturan kita
  dikalibrasi dari outcome historis sendiri.
- Jangan pakai pola "Buy/Watch/Avoid + skor 0–100 + alert Telegram".
- Jangan memakai tampilan wallet/portfolio, PnL, atau tokenized stocks.
- Jangan salin `xray.json`/"Show the API" overlay mentah-mentah. Konsep "ketuk angka untuk lihat sumber" boleh, tapi bangun sendiri
  dan arahkan ke field snapshot kita.
- Yang boleh dipelajari: pola proxy server-side untuk key, fallback sampel yang jujur ditandai, cara membaca `/tokens/{address}/info`
  dan `top_holders` (top 10 tanpa LP).
- Yang membuat kita beda dan harus menonjol di README/video: dataset historis token yang sudah selesai, aturan RUG/RUN deterministik
  dan publik, loop tebak -> reveal time-lapse -> "clue yang kamu lewatkan", commit-reveal onchain.

---

## 6. Setup AI (Build with AI, halaman Claude Code)

Dari https://docs.coingecko.com/ai-integration/claude-code dan halaman Builder Kit:

```bash
# 1. Agent Skill (pengetahuan endpoint dan SDK)
npx skills add coingecko/skills -g -y

# 2. CoinGecko MCP: pilih satu
claude mcp add --transport http coingecko https://mcp.api.coingecko.com/mcp        # Free (keyless), rate limit bersama
claude mcp add --transport http coingecko https://mcp.pro-api.coingecko.com/mcp    # pakai API key; lalu jalankan /mcp di Claude Code untuk autentikasi (OAuth via browser)

# Alternatif lokal (key lewat env, tanpa OAuth browser) dari halaman MCP server:
claude mcp add coingecko -e COINGECKO_PRO_API_KEY=YOUR_API_KEY -e COINGECKO_ENVIRONMENT=pro -- npx -y @coingecko/coingecko-mcp

# 3. Docs MCP
claude mcp add --transport http coingecko-docs https://docs.coingecko.com/mcp

# 4. Verifikasi
claude mcp list
```

Solana (dari Builder Kit):
```bash
npx skills add https://github.com/solana-foundation/solana-dev-skill
claude mcp add --transport http solana-mcp https://mcp.solana.com/mcp
```

Catatan:
- Opsi lokal menaruh key di config MCP lokal; jangan pernah commit file config itu.
- Halaman Claude Code juga menyediakan "SDK Prompts" untuk `CLAUDE.md`: TypeScript SDK `npm install @coingecko/coingecko-typescript`,
  `new Coingecko({ proAPIKey: process.env[...], environment: 'pro', maxRetries: 2 })`, verifikasi nama method di
  `https://docs.coingecko.com/reference/{operationId}.md` (bagian SDK Examples), jangan menebak nama method.
- Docs juga punya search untuk agent: `https://docs.coingecko.com/.well-known/search?q={query}`, dan indeks `https://docs.coingecko.com/llms.txt`.
- Halaman lain di Build with AI: CLI, x402 (pay-per-use), Codex, Cursor, Kiro, Antigravity, OpenClaw, Notion.

---

## 7. Lanskap kompetitor

Colosseum Copilot skill ada di `~/.claude/skills/colosseum-copilot`, tetapi **token Copilot belum dikonfigurasi** (status: missing),
jadi database 5.400+ proyek Colosseum **tidak bisa dicek**. Pencarian web untuk proyek Colosseum bertema rug detection/prediction game
tidak menemukan yang cocok. Itu bukan bukti tidak ada. Untuk memastikan, buat token di https://arena.colosseum.org/copilot lalu jalankan skill.

| Produk | Kategori | Apa yang dilakukan (yang terbaca) | Beda dengan kita |
| --- | --- | --- | --- |
| RugCheck (rugcheck.xyz) | Rug checker | Pemindai risiko token Solana (halaman resmi hanya terbaca judulnya; detail skor dari sumber sekunder: authority, likuiditas, konsentrasi holder) | Alat cek token **sekarang**, bukan latihan. Tidak ada outcome, umpan balik, atau skor kemampuan user |
| Builder Kit recipe Wallet/Trading | Safety badge / screener | GT Score, authority, top 10, honeypot; gate Avoid | Sama seperti di atas; juga referensi resmi juri, jadi harus dihindari secara visual dan konsep |
| Swipe.fun | Swipe-to-trade Solana | "Tinder for meme coins": feed kurasi, swipe untuk trading dengan wallet berisi dana (rilis beta Nov 2024) | Uang asli, token live, tanpa edukasi atau jawaban. Kita: token historis, tanpa modal, ada reveal dan pelajaran |
| Slide.fun (dari hasil pencarian, belum dibaca langsung) | Swipe-to-trade Telegram | Feed video token live, beli/jual dengan tap | Sama: trading, bukan latihan |
| Bull or Bear (FomoDejavu) | Game chart edukasi | Potongan chart historis saham/crypto, tebak naik/turun, feedback instan, streak, tanpa uang | Paling mirip mekaniknya. Beda: kita khusus token long tail Solana, pertanyaan rug/hidup dalam 30 hari, sinyal fundamental onchain (holder, authority, likuiditas, launchpad), "clue yang kamu lewatkan", commit-reveal onchain |
| Rug.fun | Game memecoin di Base | Game 24 jam: buat/beli memecoin; yang di tengah peringkat likuiditas "di-rug" (Mei 2024) | Spekulasi uang asli di Base, bukan prediksi atau edukasi |
| Brief: PredictTok, Chomp, Trepa, Crypto Fantasy League, Predict It | Referensi pola pemenang | Dari brief bagian 4, tidak diverifikasi ulang sesi ini | Pola feed swipe + reveal diambil; kelemahan Predict It (jawaban terbaca onchain) dihindari dengan commit-reveal |
| Riset akademik (SolRugDetector, SolRPDS) | Dataset/deteksi | Paper deteksi rug di Solana (dari hasil pencarian, isinya tidak dibaca) | Bisa jadi referensi validasi aturan RUG/RUN, bukan kompetitor produk |

**Yang membuat kita beda (untuk pitch):**
1. Latihan dengan **token asli yang sudah selesai ceritanya**, jadi jawaban instan dan jujur (bukan opini skor risiko).
2. Fokus **mengukur dan melatih kemampuan user** (akurasi, streak, clue yang terlewat), bukan memberi verdict "aman/bahaya".
3. Anti-bocor: semua angka kartu adalah kondisi T0+24 jam, identitas disamarkan, jawaban dikunci onchain lewat commit-reveal.
4. Tanpa modal: Practice gratis, cocok untuk lens Consumer ("orang baru crypto bisa pakai tanpa bantuan").

---

## 8. Sumber (dibaca sesi ini)

- Hackathon: https://superteam.fun/earn/hackathon/long-tail (FAQ dibuka lewat browser)
- Listing Consumer: https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data
- Builder Kit: https://faint-thicket-5vqq.here.now/index.html ; recipe https://faint-thicket-5vqq.here.now/recipes/consumer-wallet/
- Source kit: https://github.com/cg-growth/content/tree/main/hackathon-kits/long-tail-builder-kit
  (`site/recipes/consumer-wallet/README.md`, `site/recipes/trading-screener/README.md`, `site/shared/layout.js`, `site/recipes/consumer-wallet/app.js`)
- Attribution guide: https://brand.coingecko.com/resources/attribution-guide
- Brand kit: https://brand.coingecko.com/resources/brand-kit
- API Terms (Latest Version 5 Sept 2025): https://www.coingecko.com/en/api_terms (dibaca lewat browser; curl/jina diblok verifikasi Cloudflare)
- Build with AI: https://docs.coingecko.com/ai-integration ; https://docs.coingecko.com/ai-integration/claude-code.md ;
  https://docs.coingecko.com/ai-integration/mcp-server.md ; https://docs.coingecko.com/llms.txt
- Changelog (cache onchain, launchpad DEX ID): https://docs.coingecko.com/changelog#august-2025
- Kompetitor: https://rugcheck.xyz ; https://decrypt.co/292357/swipe-funs-open-beta-launch-is-live-simplifying-meme-coin-trading-on-solana ;
  https://decrypt.co/230157/rug-fun-turns-minting-ethereum-meme-coins-into-a-competitive-game ;
  https://fomodejavu-prod.pages.dev/games/bull-or-bear/ ;
  https://www.dextools.io/news/what-is-slide-fun-telegram-swipe-memecoin-trading-solana (hanya dari hasil pencarian) ;
  https://arxiv.org/abs/2603.24625 (hanya dari hasil pencarian)
