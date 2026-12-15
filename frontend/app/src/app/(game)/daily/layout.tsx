import { WalletProvider } from "@/components/wallet/wallet-provider";

/** Daily: the wallet provider loads here, since the pick is signed by the player's wallet. */
export default function DailyLayout({ children }: LayoutProps<"/daily">) {
  return <WalletProvider>{children}</WalletProvider>;
}
