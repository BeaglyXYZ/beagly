# frontend/landing/ (`@beagly/landing`)

The public landing page. Owner: Izhar. **Read `AGENTS.md` first.**

```sh
cp .env.example .env.local
pnpm --filter @beagly/landing dev   # http://localhost:3001
```

- Static and fast: no wallet, no `@solana/*`, no backend calls. Build-time content only.
- Sections: hero with "Play now" (`NEXT_PUBLIC_APP_URL`), how a round works, why it is fair (answer locked on Solana
  before the card is shown), demo video, CoinGecko attribution.
- Any screenshot or number shown must come from the real app or a recorded API response (root rule 5). No invented
  stats ("10k players").
- Do not show a real token's name next to a card that is still in a live deck.
