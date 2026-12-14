import type { Metadata } from "next";
import { QuickGame } from "@/components/quick/quick-game";
import { WalletGate } from "@/components/wallet/wallet-gate";

export const metadata: Metadata = { title: "Quick: Beagly" };

/** Quick mode (#33): predict RUG or RUN with test tUSDC against the house, settled on Solana. */
export default function QuickPage() {
  return (
    <WalletGate reason="Quick uses free test tUSDC on Solana devnet. Connect a wallet to start; you will not need SOL.">
      <QuickGame />
    </WalletGate>
  );
}
