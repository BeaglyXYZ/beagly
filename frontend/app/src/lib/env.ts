// Public settings (NEXT_PUBLIC_*, shipped to the browser): never a secret here. See .env.example.

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787").replace(
  /\/$/,
  "",
);
export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
export const CHAIN = (process.env.NEXT_PUBLIC_SOLANA_CHAIN ??
  "solana:devnet") as `solana:${string}`;
export const PROGRAM_ID =
  process.env.NEXT_PUBLIC_BEAGLY_PROGRAM_ID || "96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm";
export const EXPLORER_CLUSTER = process.env.NEXT_PUBLIC_EXPLORER_CLUSTER ?? "devnet";

/** Solana Explorer link for a transaction or an account on the app's cluster. */
export const explorer = (kind: "tx" | "address", id: string) =>
  `https://explorer.solana.com/${kind}/${id}?cluster=${EXPLORER_CLUSTER}`;
