# Kebijakan data CoinGecko

Diputuskan 12 Des 2026 (Axel menyerahkan keputusan ke Claude). Dasarnya bagian "Data Caching and Storage" di API Terms, dirangkum di `docs/research/hackathon-rules-attribution.md`. Kalau CoinGecko menjawab tertulis
dan jawabannya lebih longgar, kebijakan ini boleh dilonggarkan lewat PR yang mengutip jawabannya.

## 1. Penyimpanan data (patuh terms tanpa menunggu jawaban)

| Aturan terms | Yang kita lakukan |
| --- | --- |
| Refresh cache minimal tiap 24 jam | Job harian (D2/D3) mengambil ulang data untuk semua kartu di deck aktif dan memperbarui `fetched_at`. Kartu yang tidak bisa diambil ulang ditarik dari deck |
| Enkripsi data tersimpan | Postgres terkelola dengan enkripsi at rest dan TLS; tidak ada salinan data mentah di repo selain sampel riset kecil di `docs/research/samples` |
| Hapus bila akses berhenti | **Ditunda atas keputusan Axel (12 Des 2026).** Proyek kemungkinan berlanjut setelah hackathon, dan Axel akan mengajukan permohonan ke CoinGecko. Skrip purge tidak dibuat dan tidak dijalankan sampai ada aba-aba dari Axel. Data tetap disimpan per tabel dengan penanda sumber, supaya penghapusan bisa dilakukan kapan pun diputuskan |
| Simpan seperlunya | Hanya field yang dipakai kartu, reveal, outcome, dan Detective. Setiap nilai menyimpan endpoint dan waktu ambil |

**Live recorder (`backend/src/live/`, issue #15).** Nilai `at24h` (holder, security, GT score) sengaja
dibekukan pada pembacaan T0+24h: me-refresh-nya berarti menimpa nilai T0+24h dengan nilai hari ini, dan itu
justru bocor jawaban. Jadi aturan refresh 24 jam **belum dipenuhi untuk tabel `live_*`** (juga belum untuk tabel
historis: job refresh D2/D3 belum ada). Status: pending, ikut pertanyaan 1 ke CoinGecko. Yang sudah dilakukan:
hanya field yang dipakai disimpan (tanpa alamat holder, tanpa respons mentah), setiap nilai menyimpan endpoint
dan waktu ambil, semuanya di tabel `live_*` per pool sehingga bisa dihapus kapan pun. Enkripsi at rest
mengikuti Postgres terkelola saat deploy (Dimas); Postgres lokal untuk dev tidak terenkripsi.

**Onchain hanya hash.** Leaf Merkle berisi hash metadata kartu dan bit outcome, bukan data CoinGecko. Setelah reveal,
outcome RUG/RUN satu kartu terlihat onchain dan tidak bisa dihapus. Itu satu bit hasil aturan publik kita, bukan harga
atau volume, tapi tetap kita tanyakan (pertanyaan 2 di bawah).

## 2. Label RUG/RUN

Label dihitung ulang dari data yang tersimpan setiap refresh, dengan aturan publik bervesi (`rule_version`), dan selalu
tampil bersama atribusi. Label tidak dijual, tidak diekspor sebagai dataset, dan tidak ada API publik yang
mengembalikan data CoinGecko mentah dalam jumlah besar.

## 3. Mode game

Beagly adalah **game prediksi RUG/RUN** (keputusan Axel, 12 Des 2026): Practice (gratis), Quick (prediksi melawan
vault house, settle langsung), dan Battle Royale (room antar pemain, sistem gugur). Hadiahnya tUSDC devnet. Arena poin
dihapus. Detail: `docs/design/game-modes.md`.

## 4. Pesan untuk CoinGecko

Kirim di grup Telegram builders hackathon (atau email ke support@coingecko.com). Permohonan lanjutan akses data
setelah hackathon dikirim terpisah oleh Axel. Jawaban disimpan di
`docs/research/hackathon-rules-attribution.md`.

> Hi CoinGecko team, we're building a Consumer Apps entry for the Long Tail hackathon: a swipe game where players see a
> disguised Solana token as it looked 24 hours after its pool launched and predict whether it rugs within 7 days (rule R6v1: price below 10% of the card price, or trading dead).
> We have three questions about the API Terms:
>
> 1. **Storage.** We store the onchain data behind each card (OHLCV, trades, pool info) in an encrypted database,
>    refresh it at least every 24 hours, and delete it if access ends. Is that enough? Does the hackathon key expiring on
>    31 Dec 2026 count as termination that requires deleting it?
> 2. **Derived labels.** We compute a RUG/RUN label from that data with a public rule and show it with GeckoTerminal
>    attribution. After a round closes, one outcome bit per card is revealed on Solana as part of a commitment proof
>    (no prices or volumes onchain). Is this allowed under the "derive" clause?
> 3. **Eligibility.** Our team is in Indonesia. Is Indonesia on the excluded list?
>
> Thanks!
