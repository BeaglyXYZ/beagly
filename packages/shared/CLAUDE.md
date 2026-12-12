# packages/shared (`@beagly/shared`)

Owner of the hash scheme: Axel. Used by backend and frontend; ships TypeScript source.

- `src/hash.ts` must match `contract/programs/beagly/src/hashing.rs` byte for byte. The golden
  vectors in `src/hash.test.ts` are the same as the Rust tests: change both in one PR.
- `src/attribution.ts`: the CoinGecko/GeckoTerminal attribution text and links.
- No Node-only or browser-only APIs here; it runs in both.

`pnpm --filter @beagly/shared test`
