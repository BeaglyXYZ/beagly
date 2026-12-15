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
      <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col">
        <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
          <Link href="/" className="flex items-center gap-2 text-base font-bold tracking-tight">
            {/* biome-ignore lint/performance/noImgElement: small static SVG */}
            <img src="/logo.svg" alt="" width={22} height={24} />
            Beagly
            <span className="bg-white/[0.06] px-1.5 py-0.5 text-[0.6875rem] font-semibold tracking-[0.14em] text-white/60 uppercase ring-1 ring-white/10">
              Admin
            </span>
          </Link>
          <WalletBar />
        </header>
        <main className="flex flex-1 flex-col px-4 py-4">{children}</main>
      </div>
    </WalletProvider>
  );
}
