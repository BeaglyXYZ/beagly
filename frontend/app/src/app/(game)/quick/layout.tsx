import { WalletProvider } from "@/components/wallet/wallet-provider";

/** Quick needs a wallet: the provider loads on this route only, never on Practice. */
export default function QuickLayout({ children }: LayoutProps<"/quick">) {
  return <WalletProvider>{children}</WalletProvider>;
}
