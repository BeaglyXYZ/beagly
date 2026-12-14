import type { Metadata } from "next";
import Link from "next/link";
import { WalletBar } from "@/components/wallet/wallet-gate";
import { WalletProvider } from "@/components/wallet/wallet-provider";

export const metadata: Metadata = {
  title: "Beagly admin",
  robots: { index: false, follow: false },
};

/** The team's admin page: its own header, outside the game layout, with the wallet provider. */
export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <WalletProvider>
      <div className="mx-auto flex min-h-dvh max-w-6xl flex-col">
        <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
          <Link href="/" className="flex items-center gap-2 text-lg font-medium tracking-tight">
            {/* biome-ignore lint/performance/noImgElement: small static SVG */}
            <img src="/logo.svg" alt="" width={24} height={27} />
            Beagly <span className="text-white/50">admin</span>
          </Link>
          <WalletBar />
        </header>
        <main className="flex flex-1 flex-col px-4 py-5">{children}</main>
      </div>
    </WalletProvider>
  );
}
