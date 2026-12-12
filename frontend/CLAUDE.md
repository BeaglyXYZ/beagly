# frontend/

Two separate Next.js 16 apps (App Router, React 19.3, Tailwind 4), both owned by Izhar and run with pnpm:

| Folder | Package | Port | What |
| --- | --- | --- | --- |
| `app/` | `@beagly/app` | 3000 | The game: feed, swipe, reveal, verification panel, wallet. Talks to the backend and devnet |
| `landing/` | `@beagly/landing` | 3001 | Marketing landing page: what it is, how it works, proof on Solana, demo video, "Play now" link to the app. Static, no wallet, no backend calls |

They are separate so the landing page stays small, fast and static, and can deploy on its own (two Vercel
projects: root directory `frontend/app` and `frontend/landing`). Shared code (types, attribution, design tokens
if they grow) goes in `packages/`, not copied between the two.

Rules for both: read `AGENTS.md` in each app first (this Next.js version differs from older docs); never call
CoinGecko from the browser; no secret in a `NEXT_PUBLIC_` variable; `ATTRIBUTION` from `@beagly/shared` on every
screen that shows CoinGecko data; layout and size changes animate smoothly and respect `prefers-reduced-motion`.
Each app's own notes are in its `CLAUDE.md`.
