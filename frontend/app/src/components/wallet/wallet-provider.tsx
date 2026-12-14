"use client";

import {
  type ClientWithWallet,
  isWalletWarmingUp,
  type WalletState,
} from "@solana/kit-plugin-wallet";
import { createContext, type ReactNode, useContext, useState, useSyncExternalStore } from "react";
import { getWalletClient } from "@/lib/solana/wallet-client";

const WalletContext = createContext<ClientWithWallet | null>(null);

/**
 * Wallet Standard provider for the wallet routes only (Quick, Battle Royale, admin, me). Practice
 * never loads it. Put it in a route layout, never in the root or (game) layout.
 */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [client] = useState(getWalletClient);
  return <WalletContext value={client}>{children}</WalletContext>;
}

export type BeaglyWallet = WalletState["wallets"][number];
export type BeaglyConnection = NonNullable<WalletState["connected"]>;

/** What the server renders and hydration starts from: nothing known yet. */
const PENDING: WalletState = {
  connected: null,
  reconnectingTo: null,
  status: "pending",
  wallets: [],
};
const noSubscribe = () => () => {};

/**
 * The connected wallet. `ready` is false while the silent reconnect runs (render a placeholder,
 * not a connect button). `signer` signs txs (null for read-only wallets).
 */
export function useBeaglyWallet() {
  const client = useContext(WalletContext);
  const state = useSyncExternalStore(
    client?.wallet.subscribe ?? noSubscribe,
    () => client?.wallet.getState() ?? PENDING,
    () => PENDING,
  );
  const connected = state.connected;
  return {
    status: state.status,
    ready: client !== null && !isWalletWarmingUp(state.status),
    wallets: state.wallets,
    connected,
    address: connected?.account.address ?? null,
    signer: connected?.signer ?? null,
    walletName: connected?.wallet.name ?? null,
    /** Resolves once connected; rejects when the user declines. A superseded call is ignored. */
    connect: async (w: BeaglyWallet) => {
      if (!client) throw new Error("Wallets load in the browser only.");
      try {
        await client.wallet.connect(w);
      } catch (e) {
        if ((e as Error).name !== "AbortError") throw e;
      }
    },
    disconnect: async () => {
      await client?.wallet.disconnect();
    },
  };
}
