# Mode game: Quick dan Battle Royale

Draft 12 Des 2026, dari ide Axel. Disetujui: Quick + Battle Royale sistem gugur, menggantikan Arena poin. Beagly adalah
**game prediksi RUG/RUN**: pemain memprediksi hasil token berdasarkan data, dan prediksi yang benar dibayar. Uangnya
tUSDC devnet (mock). Waktu dan aturan Battle Royale diatur admin.

## 0. Ringkasan

| | Quick | Battle Royale |
| --- | --- | --- |
| Lawan | Pool likuiditas kita (house) | Pemain lain di room |
| Settle | Langsung setelah swipe (transaksi reveal terpisah dari relayer) | Per putaran, sampai tersisa pemenang |
| Hadiah dari | Vault house | Stake pemain yang kalah |
| Room | Tidak ada | Publik, atau privat dengan kode; minimal 2 pemain |

Kedua mode memakai **saldo yang di-deposit sekali di awal** dan **session key**, jadi swipe tidak memunculkan popup
wallet (§3).

## 1. Quick: pemain lawan house

### Rumus pembayaran

Notasi:
- `p_RUG`, `p_RUN`: porsi RUG dan RUN di set kartu Quick. Deck default 50:50 (keputusan 12 Des, `research/horizon-study.md`), jadi `p_RUG = p_RUN = 0,5` dan multiplier kedua sisi sama. Contoh lain di bawah memakai 60:40 untuk menunjukkan rumusnya.
  Nilainya dipublikasikan bersama Merkle root set itu.
- `h`: house edge. Contoh 3%.

Multiplier untuk tebakan benar di sisi `s`:

```
m_s = (1 − h) / p_s

m_RUG = 0,97 / 0,6 = 1,617×
m_RUN = 0,97 / 0,4 = 2,425×
```

- Benar: terima `stake × m_s` (stake ikut kembali).
- Salah: stake masuk vault house.

**Kenapa begini.** Pemain yang menebak asal, sisi mana pun yang dipilih, punya ekspektasi `p_s × m_s − 1 = −h`, jadi
house tidak bisa dikuras dengan selalu memilih sisi mayoritas. Pemain yang benar-benar bisa membaca kartu menang
melawan house. Itu memang tujuannya: skill dibayar.

Contoh dengan stake 10 tUSDC:
- Pemain menebak RUN dan benar: dapat 24,25 (untung 14,25).
- Pemain menebak RUG dan salah: kehilangan 10.

### Menjaga vault tetap sanggup bayar

- `reserved_liability` = total kemungkinan pembayaran untuk prediksi yang belum settle. Karena Quick settle dalam transaksi yang
  sama, nilainya hampir selalu 0. Tetap dicatat untuk kasus reveal yang tertunda.
- Prediksi ditolak kalau `stake × (m_s − 1) > 1% × (saldo vault − reserved)`.
- Batas per pemain per hari, misalnya 500 tUSDC (configurable).
- PnL vault ditampilkan publik: berapa yang dibayar ke pemain dan berapa yang masuk.

### Odds dinamis (opsional, nanti)

Pengganti `p_s` tetap bisa memakai harga ala Polymarket per kartu (LMSR): makin banyak orang menebak RUG pada satu kartu,
makin kecil multiplier RUG-nya. Ini hanya masuk akal kalau satu kartu dimainkan banyak orang. Di Quick tiap kartu
hanya dipakai sekali (§4), jadi rumus tetap di atas yang dipakai.

### Stake tetap per kartu dan skip

Keputusan Axel, 12 Des 2026:
- **Pemain tidak memilih jumlah.** Setiap set kartu Quick punya `stake` yang diatur admin, misal 1 tUSDC. Kartu
  menampilkan stake dan hasil kedua sisi ("Stake 1 tUSDC · RUG → 1,62 · RUN → 2,43"), dan pemain cukup swipe kiri
  atau kanan. Stake tetap juga membatasi risiko vault, karena pemain tidak bisa memperbesar taruhan saat yakin.
- **Scroll = skip.** Kartu yang di-scroll tanpa swipe tidak memindahkan uang. Kartu itu tetap terpakai (`used`) dan
  tidak pernah muncul lagi, jadi kartu di-deal sedikit demi sedikit mengikuti scroll supaya stok tidak terbuang.
  Kartu yang di-deal bisa ditebak sampai `deal_ttl` habis.
- Skip membuat pemain bisa memilih kartu yang dia yakini. Itu sah: memilih kapan yakin adalah bagian dari skill
  membaca token. Akibatnya kebutuhan kartu Quick naik sebesar porsi skip (kalau 30% di-skip, butuh ±1,4× kartu).
- Battle Royale tidak punya skip: tidak menebak sampai waktu habis dihitung salah.

## 2. Battle Royale: pemain lawan pemain

### Alur room

1. **Admin** menetapkan `RoyaleSettings` lewat halaman admin: `pick_time` (misal 15 detik), `rounds_max` (misal 10),
   entry yang diizinkan, `max_players` (2–16), fee, dan jadwal room publik. Room privat dengan kode boleh dibuat
   pemain, tapi tetap memakai `RoyaleSettings`.
2. Pemain join sebelum waktu mulai, dan entry dipotong dari saldo deposit. Room mulai sesuai jadwal kalau ada minimal 2
   pemain; kalau kurang, room batal dan entry kembali.
3. Tiap putaran, satu kartu diundi onchain dan semua pemain yang masih hidup melihat kartu yang sama.
4. Pemain swipe dalam `pick_time`. Tebakan disegel (commit) supaya tidak bisa dicontek; tidak swipe dihitung salah.
5. Setelah waktu habis, tebakan dibuka, jawaban kartu di-reveal, lalu yang salah tereliminasi.

### Rumus

```
N     = jumlah pemain
E     = entry per pemain
f     = fee protokol (misal 2%, bisa 0 di devnet)
Pot   = N × E × (1 − f)
A_r   = pemain hidup yang benar di putaran r
```

Aturan eliminasi tiap putaran:
- Kalau `A_r` tidak kosong: hanya `A_r` yang lanjut, sisanya tereliminasi.
- Kalau `A_r` kosong (semua salah): putaran batal, tidak ada yang tereliminasi.

Room selesai saat tersisa 1 pemain, atau saat `rounds_max` tercapai. Setiap yang tersisa menerima `Pot / |hidup|`.

### Kalau semua sama-sama menang

**Tidak ada yang kalah, jadi tidak ada uang yang bisa dibagi sebagai untung.** Semua pemain yang bertahan sampai
`rounds_max` membagi pot rata: masing-masing menerima kembali `E × (1 − f)`, yaitu entry mereka sendiri dikurangi fee.

Polymarket bekerja sama. Satu share YES dan satu share NO selalu berjumlah $1. Kalau semua orang memegang sisi yang
menang, mereka hanya mendapatkan kembali uang yang mereka masukkan; untung selalu datang dari pihak yang kalah.
**House tidak menambah hadiah di Battle Royale**, supaya vault Quick tidak bisa dikuras lewat room berisi akun palsu
yang semuanya menebak benar.

Contoh dengan 4 pemain, entry 5, dan fee 2% (Pot = 19,6):

| Putaran | Hasil | Hidup |
| --- | --- | --- |
| 1 | A, B, C benar; D salah | A, B, C |
| 2 | Semua salah, putaran batal | A, B, C |
| 3 | A benar; B dan C salah | A, menang 19,6 (untung 14,6) |

Kalau A, B, dan C terus benar sampai putaran 10, masing-masing menerima 6,53.

### Varian skor (alternatif)

Tanpa eliminasi: semua pemain menebak `R` kartu, lalu pembayarannya `Pot × skor_i / Σ skor`. Kalau semua skornya sama,
hasilnya sama dengan pembagian rata di atas. Varian ini kurang dramatis untuk mode bernama "battle royale", tapi room
tidak pernah berakhir terlalu cepat.

## 3. Deposit sekali, swipe tanpa popup

Usulannya non-custodial: uang pemain masuk ke vault milik program, bukan ke wallet tim.

```
[Wallet] --(1 tanda tangan: deposit tUSDC + daftarkan session key)--> Program: PlayerAccount{balance, session}
[Browser] session key (keypair sementara, disimpan di browser)
   swipe --> transaksi prediksi ditandatangani session key --> backend relayer (bayar fee, tambah reveal) --> Program
[Wallet] --(tanda tangan)--> withdraw kapan saja
```

- **Session key** dibuat di browser saat pemain deposit dan didaftarkan onchain dengan masa berlaku (misal 24 jam) dan
  batas total stake. Session key hanya bisa memasang prediksi dari saldo internal. Ia tidak bisa withdraw atau
  transfer, jadi kalau bocor kerugiannya paling banyak sebesar batas itu.
- **Prediksi tidak memindahkan token**, hanya mengubah angka `balance` di akun program. Transaksinya murah dan cepat.
  Token baru berpindah saat deposit, withdraw, dan pembayaran dari house.
- **Fee SOL dibayar relayer** (sponsor), jadi pemain tidak perlu SOL.
- **Withdraw selalu ditandatangani wallet utama**, bukan session key.
- Alternatif custodial, yaitu deposit ke wallet backend dengan buku besar di database, lebih sederhana tapi pemain
  harus percaya pada kita. Itu juga melemahkan nilai jual "bisa dicek di Solana". Tidak disarankan.

## 4. Quick: alur satu swipe

1. **Deal** dikirim saat feed dimuat atau hampir habis. Program mengundi K indeks kartu (misal 5) untuk pemain dari
   SlotHashes, lalu menandai kartu itu terpakai. Backend menyajikan data kartu untuk indeks tersebut.
2. **Swipe.** Browser menandatangani instruksi `predict(card, side, stake)` dengan session key dan mengirimnya ke relayer.
   Relayer menandatangani sebagai fee payer dan mengirim prediksi itu. Sesudah prediksi masuk, relayer (atau sweeper)
   mengirim `reveal(card, outcome, proof)` di **transaksi terpisah** yang memverifikasi Merkle proof, settle, dan
   membayar. Dua transaksi, bukan satu: klien yang memegang reveal sebelum menebak sudah tahu jawabannya. Program
   memang menerima keduanya dalam satu transaksi (dipakai tes LiteSVM), tapi itu bukan alur app. Hasilnya tampil
   sekitar 0,5–1 detik setelah swipe; animasi reveal menutupi jeda itu.
3. **Relayer tidak bisa curang dengan menahan prediksi yang menang.** Pemain bisa mengirim `predict` sendiri tanpa reveal.
   Kalau tidak ada reveal dalam T menit, pemain boleh `claim_timeout`: stake kembali ditambah kompensasi (misal
   dibayar seolah menang). Dengan begitu menahan reveal justru merugikan house.

### Kenapa kartu Quick hanya boleh dipakai sekali

Setelah reveal, jawaban kartu itu terbaca onchain. Kalau kartu yang sama bisa muncul lagi untuk orang lain, bot cukup
membaca riwayat reveal lalu menebak dengan pasti dan menguras vault. Karena itu set kartu Quick memakai bitmap `used`:
setiap kartu keluar sekali secara global. Practice (tanpa uang) tetap boleh memakai ulang kartu.

**Konsekuensinya, Quick butuh banyak kartu.** Dari `docs/research/dataset-feasibility.md`, 1.000 kartu butuh sekitar
8.700 call. 10.000 kartu sekitar 87.000 call (17% kuota bulanan), dan apakah stok pool di CoinGecko cukup untuk itu
**belum terbukti** (kedalaman paging megafilter). Pipeline perlu terus menambah set baru, dan Quick berhenti menerima
prediksi saat kartunya habis.

## 5. Akun program (perubahan dari desain sebelumnya)

| Akun | Isi |
| --- | --- |
| `Config` | authority, daftar admin, relayer, mint tUSDC, `h`, `f`, batas, pause per mode |
| `RoyaleSettings` | `pick_time`, `rounds_max`, entry yang diizinkan, `max_players`, fee, jendela pendaftaran (diatur admin) |
| `CardSet` | `merkle_root`, `kind` (Practice / Quick / Royale), `p_RUG`, jumlah leaf, bitmap `used` |
| `HouseVault` | ATA tUSDC milik PDA, `reserved_liability`, statistik PnL |
| `PlayerAccount` | `balance`, `session_key`, `session_expiry`, `session_limit`, `session_spent` |
| `QuickDeal` | kartu yang sudah di-deal untuk pemain dan statusnya |
| `Room` | kode hash (privat), entry, pemain (≤ 16), bitmap hidup, putaran, kartu sekarang, deadline, pot |
| `RoomPick` | commit tebakan per pemain per putaran |

Room privat: kode dicek backend, lalu backend ikut menandatangani `join_room`. Menyimpan hash kode onchain saja tidak
cukup, karena kode akan terlihat di transaksi `join` pertama.

## 6. Hal yang perlu dijaga

1. **Kecurangan dengan identifikasi token.** Ada insentif mencocokkan chart kartu ke GeckoTerminal untuk mencari token
   aslinya. Penyamaran kartu (D2) harus diuji dengan mencoba mencarinya sendiri.
2. **Stok kartu** untuk Quick (§4).
3. **Edukasi tetap di setiap mode.** Reveal dan kartu pelajaran muncul setelah setiap prediksi, di Practice, Quick,
   maupun Battle Royale.

## 7. Detail implementasi program (contract/, 12 Des 2026)

Hal yang diperjelas saat program dibuat. Kode: `contract/programs/beagly`, catatan teknis: `contract/CLAUDE.md`.

- **Encoding hasil: 0 = RUN, 1 = RUG**, mengikuti `packages/shared/src/hash.ts` yang sudah ada. Catatan di
  `docs/research/solana-design.md` §3.2 menulis sebaliknya; yang berlaku adalah kode.
- **Undian dua langkah.** `quick_request_deal` / `start_room` mencatat `seed_slot = slot + 1`. Setelah slot itu lewat,
  siapa pun memanggil `quick_draw` / `royale_draw`, yang memakai hash slot pertama `>= seed_slot` di SlotHashes,
  `draw_id` dari `CardSet.draw_nonce`, dan Merkle root. Kartu dipilih dengan probing maju pada bitmap `used`. Jadi
  pemain maupun relayer tidak bisa memilih kartu, dan undian bisa dihitung ulang dari data publik.
- **Quick, stake tetap per kartu.** `CardSet.stake` diisi Config authority saat publish dan bisa diubah dengan
  `set_card_set_stake` (juga hanya authority). Nilainya disalin ke `QuickDeal.stake` saat deal diminta, jadi perubahan hanya berlaku untuk deal
  berikutnya. `quick_predict(card_index, side)` tidak menerima jumlah. `quick_min_stake` dihapus dari `Config`.
- **Quick, deal bertahap dan skip.** `quick_request_deal(count)` mengundi 1–5 kartu, jadi app bisa deal sambil pemain
  scroll. Deal kedaluwarsa setelah `quick_deal_ttl_secs` (60 detik–24 jam, diatur admin). Kartu yang tidak diprediksi
  sebelum itu dilewati untuk selamanya: tetap `used`, tidak punya `claim_timeout`, dan tidak memindahkan uang.
- **Quick, tidak ada bocoran.** `quick_settle` hanya menerima kartu yang sudah diprediksi, jadi hasil kartu Quick tidak
  pernah terbuka sebelum ada yang memasang prediksi. `reserved_liability` hanya mencatat bagian untung (stake sudah ada di pool).
  `claim_timeout` membayar prediksi seolah benar.
- **Battle Royale, `RoomPick` dilebur ke `Room`.** Commit disimpan di `Room.commits[16]` dengan bitmap
  `committed`/`revealed`, jadi tidak ada akun per pemain per putaran yang harus dibuat dan ditutup. Commitment =
  `picks_hash(room.draw_id, PlayerAccount, side, salt)`.
- **Battle Royale, uang.** Entry dipotong dari saldo internal. Fee `f` masuk vault house saat room selesai, termasuk
  sisa pembulatan pembagian. Tidak commit atau tidak reveal sebelum deadline dihitung salah; semua salah = putaran batal.
  Pemenang mengambil bagiannya dengan `royale_claim`; room ditutup dengan `close_room` dan rent kembali ke pembayarnya.
- **Room privat** dibuat pemain lewat `create_private_room` (ditandatangani session key, rent dibayar relayer).
  `join_room` ke room privat wajib ikut ditandatangani relayer, yang mengecek kode room di backend.
- **Token hanya berpindah** saat deposit, withdraw, settle Quick (pool ↔ house), dan fee Battle Royale. Prediksi dan
  entry hanya mengubah `PlayerAccount.balance`.
- **Program bisa di-upgrade, state ikut bertahan.** Program dideploy lewat BPF Upgradeable Loader dan selalu punya
  upgrade authority (tidak pernah `--final`); `pnpm upgrade:devnet` mengganti kode di program id yang sama. Setiap
  akun punya `version` di byte pertama setelah discriminator, dan akun yang hidup lama (`Config`, `HouseVault`,
  `RoyaleSettings`, `PlayerAccount`, `CardSet`) punya `_reserved` berisi nol untuk field baru tanpa migrasi.
  Upgrade authority (pengganti kode) dan `Config.authority` (daftar admin, relayer, penarikan house) adalah dua peran
  terpisah. Aturan upgrade dan cara memindahkan authority ke multisig: `contract/CLAUDE.md` bagian "Upgrades".
