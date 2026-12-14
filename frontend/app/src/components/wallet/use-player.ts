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

/** The wallet's PlayerAccount, balances and session key, read from devnet; `refresh()` re-reads. */
export function usePlayer(wallet: string | null) {
  const [state, setState] = useState<PlayerState>(EMPTY);

  const refresh = useCallback(async () => {
    if (!wallet) return;
    setState((s) => ({ ...s, loading: true, error: null }));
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
      setState({
        loading: false,
        error: null,
        player,
        balances,
        session: sessionStatus === "active" ? session : null,
        sessionStatus,
        sessionExpiry: expiry,
        relayer: relayerAddr,
      });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: errorText(e) }));
    }
  }, [wallet]);

  useEffect(() => {
    setState(EMPTY);
    void refresh();
  }, [refresh]);

  return { ...state, refresh };
}
