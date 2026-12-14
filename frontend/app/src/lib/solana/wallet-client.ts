// The Wallet Standard client (Phantom, Solflare, Backpack, ...) from @solana/kit-plugin-wallet.
// `walletWithoutSigner`: the wallet's signer is used explicitly in instructions, because the fee
// payer is usually the relayer, not the wallet. Only imported by the wallet routes.

import { createClient } from "@solana/kit";
import { type ClientWithWallet, walletWithoutSigner } from "@solana/kit-plugin-wallet";
import { CHAIN } from "@/lib/env";

let client: ClientWithWallet | null = null;

/** One client per tab (it remembers the last wallet and reconnects silently). Null on the server. */
export function getWalletClient(): ClientWithWallet | null {
  if (typeof window === "undefined") return null;
  client ??= createClient().use(walletWithoutSigner({ chain: CHAIN, storageKey: "beagly:wallet" }));
  return client;
}
