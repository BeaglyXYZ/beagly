// Venues the game draws cards from, and tokens that are never a card's subject.

/** Launch venues, in priority order (dataset-feasibility.md §6). pump-fun bonding curves are left
 *  out: 0 of 22 sampled had ≥ $1k volume in their first 24h. */
export const VENUES = [
  "pumpswap",
  "raydium",
  "raydium-launchlab",
  "meteora-damm-v2",
  "meteora-dbc",
] as const;
export type Venue = (typeof VENUES)[number];

/** Launchpad pools can graduate to another pool; their series is merged with the destination. */
export const LAUNCHPADS = new Set(["raydium-launchlab", "meteora-dbc", "pump-fun", "letsbonk-fun"]);

/** liquidity_events is tracked only for these (docs; other DEXes return 400). */
export const LIQUIDITY_EVENT_DEXES = new Set(["pumpswap", "meteora-damm-v2"]);

/** SOL, stables and LSTs: a pool whose base token is one of these is not a new launch. */
export const MAJOR_TOKENS = new Set([
  "So11111111111111111111111111111111111111112", // wSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", // cbBTC
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", // WBTC
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", // WETH
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // JitoSOL
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
]);
