import { WalletProvider } from "@/components/wallet/wallet-provider";

/** Battle Royale needs a wallet to join and predict: the provider loads on these routes only. */
export default function RoyaleLayout({ children }: LayoutProps<"/royale">) {
  return <WalletProvider>{children}</WalletProvider>;
}
