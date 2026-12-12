# Kebijakan data CoinGecko dan Arena

Diputuskan 12 Des 2026 (Axel menyerahkan keputusan ke Claude). Dasarnya bagian "Data Caching and Storage" dan larangan
"gambling" di API Terms, dirangkum di `docs/research/hackathon-rules-attribution.md`. Kalau CoinGecko menjawab tertulis
dan jawabannya lebih longgar, kebijakan ini boleh dilonggarkan lewat PR yang mengutip jawabannya.

## 1. Penyimpanan data (patuh terms tanpa menunggu jawaban)

| Aturan terms | Yang kita lakukan |
| --- | --- |
| Refresh cache minimal tiap 24 jam | Job harian (D2/D3) mengambil ulang data untuk semua kartu di deck aktif dan memperbarui `fetched_at`. Kartu yang tidak bisa diambil ulang ditarik dari deck |
| Enkripsi data tersimpan | Postgres terkelola dengan enkripsi at rest dan TLS; tidak ada salinan data mentah di repo selain sampel riset kecil di `docs/research/samples` |
| Hapus bila akses berhenti | Skrip `purge:coingecko` (D1) menghapus semua tabel yang bersumber CoinGecko. Dijalankan bila key dicabut, dan saat akses hackathon berakhir kecuali CoinGecko menyatakan lain |
| Simpan seperlunya | Hanya field yang dipakai kartu, reveal, outcome, dan Detective. Setiap nilai menyimpan endpoint dan waktu ambil |

**Onchain hanya hash.** Leaf Merkle berisi hash metadata kartu dan bit outcome, bukan data CoinGecko. Setelah reveal,
outcome RUG/RUN satu kartu terlihat onchain dan tidak bisa dihapus. Itu satu bit hasil aturan publik kita, bukan harga
atau volume, tapi tetap kita tanyakan (pertanyaan 2 di bawah).

## 2. Label RUG/RUN

Label dihitung ulang dari data yang tersimpan setiap refresh, dengan aturan publik bervesi (`rule_version`), dan selalu
tampil bersama atribusi. Label tidak dijual, tidak diekspor sebagai dataset, dan tidak ada API publik yang
mengembalikan data CoinGecko mentah dalam jumlah besar.

## 3. Arena: poin, bukan uang

**Arena memakai poin, bukan USDC.** Pool parimutuel tetap ada, tapi yang dipertaruhkan adalah poin onchain yang tidak
bisa ditransfer dan tidak bisa ditukar uang. Alasannya: terms melarang memakai API "for or to promote gambling", dan
pool USDC atas tebakan mudah dibaca sebagai taruhan. Poin tanpa nilai uang menghindari itu, tapi mekanik dan
verifikasinya tetap sama.

Akibatnya:
- A6: pool parimutuel atas poin. Tidak ada vault token, mint tUSDC, atau faucet.
- D9: faucet diganti "poin awal" saat profil dibuat.
- I6: Arena menampilkan stake dan hasil dalam poin.
- USDC hanya dipertimbangkan lagi kalau CoinGecko menyatakan tertulis bahwa itu boleh.

## 4. Pesan untuk CoinGecko

Kirim di grup Telegram builders hackathon (atau email ke support@coingecko.com). Jawaban disimpan di
`docs/research/hackathon-rules-attribution.md`.

> Hi CoinGecko team, we're building a Consumer Apps entry for the Long Tail hackathon: a swipe game where players see a
> disguised Solana token as it looked 24 hours after its pool launched and guess whether it rugged within 30 days.
> We have four questions about the API Terms:
>
> 1. **Storage.** We store the onchain data behind each card (OHLCV, trades, pool info) in an encrypted database,
>    refresh it at least every 24 hours, and delete it if access ends. Is that enough? Does the hackathon key expiring on
>    31 Dec 2026 count as termination that requires deleting it?
> 2. **Derived labels.** We compute a RUG/RUN label from that data with a public rule and show it with GeckoTerminal
>    attribution. After a round closes, one outcome bit per card is revealed on Solana as part of a commitment proof
>    (no prices or volumes onchain). Is this allowed under the "derive" clause?
> 3. **Gambling.** The competitive mode uses non-transferable points with no cash value, never money or tokens. Is that
>    fine under the gambling clause? Would a devnet test-token pool also be fine?
> 4. **Eligibility.** Our team is in Indonesia. Is Indonesia on the excluded list?
>
> Thanks!
