import type { Metadata } from "next";
import { SettingsPanel } from "@/components/wallet/settings-panel";
import { WalletGate } from "@/components/wallet/wallet-gate";

export const metadata: Metadata = { title: "Wallet and settings: Beagly" };

/** Settings (#58): wallet, test tUSDC faucet, deposit + session key, withdraw. */
export default function MePage() {
  return (
    <WalletGate reason="Connect a wallet to get free test tUSDC, deposit it and manage your session key.">
      <SettingsPanel />
    </WalletGate>
  );
}
