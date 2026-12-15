"use client";

import { type Address, type KeyPairSigner, address as toAddress } from "@solana/kit";
import { useCallback, useEffect, useState } from "react";
import { relayInfo } from "@/lib/api";
import {
  fetchPlayer,
  nowSecs,
  type Player,
  type WalletBalances,
  walletBalances,
} from "@/lib/solana/chain";
import { errorText } from "@/lib/solana/relay";
import { sessionSigner } from "@/lib/solana/session";
import { useLive } from "@/lib/use-live";

const NO_KEY = "11111111111111111111111111111111";

/**
 * none: no session registered; expired; elsewhere: registered from another browser (its key is
 * not here); active: this browser holds the live session key.
 */
export type SessionStatus = "none" | "expired" | "elsewhere" | "active";

export interface PlayerState {
  loading: boolean;
  error: string | null;
  /** Null before the first deposit (no PlayerAccount yet). */
  player: Player | null;
  /** Null while unknown (never shown as 0). */
  balances: WalletBalances | null;
  session: KeyPairSigner | null;
  sessionStatus: SessionStatus;
  /** Unix seconds; null without a session. */
  sessionExpiry: number | null;
  /** The fee payer for relayed txs (`GET /v1/relay`). */
  relayer: Address | null;
}

const EMPTY: PlayerState = {
  loading: true,
  error: null,
  player: null,
  balances: null,
  session: null,
  sessionStatus: "none",
  sessionExpiry: null,
  relayer: null,
};

let relayerCache: Promise<Address> | null = null;
const relayer = () => {
  relayerCache ??= relayInfo()
    .then((r) => toAddress(r.relayer))
    .catch((e) => {
      relayerCache = null;
      throw e;
    });
  return relayerCache;
};

/** The last state read per wallet, so a screen opened again starts from it (then re-reads). */
const lastRead = new Map<string, PlayerState>();
const startFrom = (wallet: string | null): PlayerState => {
  const last = wallet ? lastRead.get(wallet) : undefined;
  return last ? { ...last, loading: true } : EMPTY;
};

/** The wallet's PlayerAccount, balances and session key, read from devnet; `refresh()` re-reads. */
export function usePlayer(wallet: string | null) {
  const [state, setState] = useState<PlayerState>(() => startFrom(wallet));

  /** Re-reads from devnet. `quiet` (the background re-read) shows no loading state and no error. */
  const refresh = useCallback(
    async (quiet = false) => {
      if (!wallet) return;
      if (!quiet) setState((s) => ({ ...s, loading: true, error: null }));
      try {
        const owner = toAddress(wallet);
        const [player, balances, relayerAddr] = await Promise.all([
          fetchPlayer(owner),
          walletBalances(owner),
          relayer(),
        ]);
        const onchainKey =
          player && player.data.sessionKey !== NO_KEY ? player.data.sessionKey : null;
        const expiry = onchainKey && player ? Number(player.data.sessionExpiry) : null;
        const session = await sessionSigner(wallet, onchainKey);
        const sessionStatus: SessionStatus = !onchainKey
          ? "none"
          : (expiry ?? 0) <= nowSecs()
            ? "expired"
            : session
              ? "active"
              : "elsewhere";
        const next: PlayerState = {
          loading: false,
          error: null,
          player,
          balances,
          session: sessionStatus === "active" ? session : null,
          sessionStatus,
          sessionExpiry: expiry,
          relayer: relayerAddr,
        };
        lastRead.set(wallet, next);
        setState(next);
      } catch (e) {
        if (!quiet) setState((s) => ({ ...s, loading: false, error: errorText(e) }));
      }
    },
    [wallet],
  );

  useEffect(() => {
    setState(startFrom(wallet));
    void refresh();
  }, [refresh, wallet]);

  // Live: balances and the session key re-read quietly while the screen is in view, so a
  // deposit, a settled call or a prize shows up without leaving the page.
  const tick = useLive(8_000);
  useEffect(() => {
    if (tick > 0) void refresh(true);
  }, [tick, refresh]);

  const reread = useCallback(() => refresh(), [refresh]);
  return { ...state, refresh: reread };
}
