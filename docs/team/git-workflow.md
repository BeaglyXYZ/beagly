# Alur Git Beagly

Diputuskan Axel, 12 Des 2026. Repo ini **hanya punya satu branch tetap: `main`**. Tidak ada `develop`.

## Aturan

1. **Satu branch = satu PR = satu perubahan yang utuh.** Biasanya itu satu issue. Issue kecil yang saling terkait dan
   enak di-review bersama boleh satu branch (misal "skema DB" + "skrip purge"); tulis semuanya di badan PR
   (`Closes #4, closes #5`). Patokannya: PR masih bisa di-review dalam sekali duduk (kira-kira < 400 baris di luar file
   generated) dan bisa di-revert tanpa ikut membuang pekerjaan lain. Pekerjaan yang tidak terkait dijadikan branch
   sendiri.
2. **Wajib `git pull` sebelum setiap push.** Tarik `main` terbaru ke branch-mu, selesaikan konflik di lokal, jalankan tes,
   baru push.
3. **Tidak ada push langsung ke `main`.** Semua perubahan masuk lewat PR. Pengecualian satu-satunya adalah commit
   scaffold pertama (12 Des 2026).
4. **Merge hanya setelah acc Axel**, setiap PR. Pakai **merge commit** (bukan squash) supaya commit kecil di branch tetap
   ada di `main`. Riwayat commit adalah konteks untuk tim dan AI, jadi setiap commit kecil, satu perubahan logis, dan
   tetap lulus build dan tes.

## Langkah per issue

```sh
# 1. Mulai dari main terbaru
git switch main
git pull origin main

# 2. Buat branch dari issue. Format: <area>/<nomor-issue>-<slug>
git switch -c contract/7-rounds-draw        # area: contract | client | backend | frontend | shared | docs | chore

# 3. Kerjakan, commit kecil dengan format conventional
git commit -m "feat(contract): draw cards from SlotHashes"

# 4. Sebelum push: tarik main terbaru dan cek ulang
git pull --rebase origin main
pnpm lint && pnpm typecheck && pnpm test   # + pnpm contract:test kalau menyentuh contract

# 5. Push dan buka PR ke main
git push -u origin contract/7-rounds-draw
gh pr create --base main --title "feat(contract): rounds and verifiable card draw" --body "Closes #7 ..."
```

Kalau branch sudah pernah di-push lalu di-rebase, push berikutnya memakai `git push --force-with-lease`
(jangan `--force` biasa). Hanya untuk branch-mu sendiri, tidak pernah untuk `main`.

## Isi PR

- Judul: format conventional, sama dengan judul issue.
- Badan: `Closes #N`, apa yang berubah, dan **hasil tes yang benar-benar dijalankan** (lint, typecheck, test, load test
  kalau ada endpoint baru). Tes yang tidak bisa jalan ditulis beserta alasannya.
- Perubahan program: sertakan diff IDL (`pnpm --filter @beagly/contract idl:sync`, client ikut di-commit) dan umumkan
  di utas Human API `beagly:idl`.
- Minta review ke pemilik area yang terdampak (lihat tabel pemilik di `CLAUDE.md`), lalu **kirim kabar `review` di
  Human API** ke utas PR. Setelah merge, kirim `done` di `beaglyxyz/beagly:main`
  (`docs/team/human-api-workflow.md` §0).

## Deploy

- **Production** dari `main` (frontend di Vercel, backend di host yang dipilih Dimas di D12).
- **Uji sebelum merge** memakai preview deploy per PR (Vercel preview) dan devnet. Tidak ada branch staging.
- Program devnet di-deploy Axel dari `main` setelah PR contract di-merge (A8).

## Yang tidak boleh masuk commit

`.env` (kecuali `.env.example`), keypair Solana, key CoinGecko, `brief.md`, `human-api-panduan.md`. `.gitignore` sudah
menutup semuanya; tetap cek `git status` sebelum commit.
