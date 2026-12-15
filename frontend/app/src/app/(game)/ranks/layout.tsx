import { WalletProvider } from "@/components/wallet/wallet-provider";

/** Ranks: the wallet provider loads here so the player's own row and progress can show. */
export default function RanksLayout({ children }: LayoutProps<"/ranks">) {
  return <WalletProvider>{children}</WalletProvider>;
}
