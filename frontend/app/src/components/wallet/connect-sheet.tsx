"use client";

import { useEffect } from "react";
import { BottomSheet } from "@/components/bottom-sheet";
import { QuickSetup } from "@/components/quick/quick-setup";
import { usePlayer } from "./use-player";
import { useBeaglyWallet, WalletProvider } from "./wallet-provider";

/**
 * The tour's "Connect wallet" over Practice: the same steps as Quick's set-up sheet (connect, get
 * test tUSDC, deposit), with its own wallet provider. Practice loads this file only when that
 * button is tapped (next/dynamic), so it stays wallet-free until then. Closes once the player can
 * play (a balance in Beagly and an active session key); the wallet is remembered for Quick and
 * Battle Royale (`beagly:wallet`).
 */
export default function ConnectSheet({ onClose }: { onClose: () => void }) {
  return (
    <WalletProvider>
      <Sheet onClose={onClose} />
    </WalletProvider>
  );
}

function Sheet({ onClose }: { onClose: () => void }) {
  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  const ready = p.sessionStatus === "active" && (p.player?.data.balance ?? 0n) > 0n;
  useEffect(() => {
    if (ready) onClose();
  }, [ready, onClose]);
  return (
    <BottomSheet
      title="Connect your wallet"
      peek="/modes/quick.webp"
      peekRatio={1152 / 928}
      peekCut={0.56}
      peekWidth={150}
      peekFront={false}
      onClose={onClose}
    >
      <p className="mb-3 text-sm text-white/60">
        Play Quick and Battle Royale with test tUSDC. It's free and has no real value.
      </p>
      <QuickSetup player={p} stake={null} />
    </BottomSheet>
  );
}
