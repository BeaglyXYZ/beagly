import { WalletProvider } from "@/components/wallet/wallet-provider";

/** Wallet settings: the provider loads on this route only, never on Practice. */
export default function MeLayout({ children }: LayoutProps<"/me">) {
  return <WalletProvider>{children}</WalletProvider>;
}
