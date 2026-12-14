import type { Metadata } from "next";
import { SettingsPanel } from "@/components/wallet/settings-panel";
import { WalletGate } from "@/components/wallet/wallet-gate";

export const metadata: Metadata = { title: "Wallet and settings: Beagly" };

/** Settings (#58): wallet, test tUSDC faucet, deposit + session key, withdraw. */
export default function MePage() {
  return (
    <WalletGate reason="Your wallet holds your test tUSDC and the key that signs your calls.">
      <SettingsPanel />
    </WalletGate>
  );
}
