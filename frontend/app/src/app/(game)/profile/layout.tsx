import { WalletProvider } from "@/components/wallet/wallet-provider";

/** Wallet settings: the provider loads on this route only, never on Practice. */
export default function ProfileLayout({ children }: LayoutProps<"/profile">) {
  return <WalletProvider>{children}</WalletProvider>;
}
