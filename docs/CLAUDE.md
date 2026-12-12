# docs/

Research and planning. `docs/README.md` is the index and holds the decisions.

- `research/*.md` are in Indonesian (team-internal), written from API calls and pages read on
  12 Dec 2026. Anything not seen there is marked "belum terbukti". Re-verify before relying on a
  figure that may have changed.
- `research/samples/` are trimmed raw CoinGecko responses (no key). `research/data/` is the
  sample dataset; `research/scripts/feasibility.mjs` rebuilds it (key from env, run it outside
  the repo or set `RAW_DIR`).
- `research/prototype/` is a throwaway prototype of the program and the TS hash; the real code
  lives in `contract/` and `packages/`.
- When a decision changes in code or an issue, update the doc in the same PR.
