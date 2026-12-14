"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { shortAddr } from "@/lib/format";
import { errorText } from "@/lib/solana/relay";
import { useBeaglyWallet } from "./wallet-provider";

const INSTALL = [
  { name: "Phantom", href: "https://phantom.com/download" },
  { name: "Solflare", href: "https://solflare.com/download" },
  { name: "Backpack", href: "https://backpack.app/download" },
] as const;

/**
 * Renders `children` once a wallet is connected; until then asks the player to connect one.
 * Needs a <WalletProvider> above it.
 */
export function WalletGate({
  children,
  reason = "Connect a Solana wallet to play with test tUSDC.",
}: {
  children: ReactNode;
  reason?: string;
}) {
  const w = useBeaglyWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!w.ready)
    return (
      <p className="px-6 py-10 text-center text-sm text-white/60" aria-live="polite">
        Checking your wallet…
      </p>
    );
  if (w.connected) return children;

  return (
    <section className="flex flex-col gap-4 px-5 py-6">
      <div>
        <h1 className="text-2xl font-semibold">Connect a wallet</h1>
        <p className="mt-1 text-sm text-white/65">{reason}</p>
      </div>
      {w.wallets.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {w.wallets.map((wallet) => (
            <li key={wallet.name}>
              <button
                type="button"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy(wallet.name);
                  setError(null);
                  try {
                    await w.connect(wallet);
                  } catch (e) {
                    setError(errorText(e));
                  } finally {
                    setBusy(null);
                  }
                }}
                className="flex w-full items-center gap-3 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-left font-medium transition-colors hover:bg-white/5 disabled:opacity-60"
              >
                {/* biome-ignore lint/performance/noImgElement: wallet icons are data: URIs */}
                <img src={wallet.icon} alt="" width={28} height={28} className="rounded-md" />
                {busy === wallet.name ? `Connecting ${wallet.name}…` : wallet.name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded-2xl border border-line bg-surface-2 p-4 text-sm text-white/70">
          <p>No Solana wallet found in this browser. Install one, then reload this page:</p>
          <p className="mt-2 flex gap-4">
            {INSTALL.map((x) => (
              <a
                key={x.name}
                href={x.href}
                target="_blank"
                rel="noreferrer"
                className="text-accent underline"
              >
                {x.name}
              </a>
            ))}
          </p>
        </div>
      )}
      <p className="text-xs text-white/50">
        Beagly runs on Solana devnet. Switch your wallet to devnet (test mode). You will not need
        SOL to play.
      </p>
      {error && (
        <p role="alert" className="text-sm text-rug">
          {error}
        </p>
      )}
    </section>
  );
}

/** A small "wallet ABCD…WXYZ, Disconnect" line for the top of a wallet screen. */
export function WalletBar() {
  const w = useBeaglyWallet();
  if (!w.address) return null;
  return (
    <div className="flex items-center justify-between gap-2 text-xs text-white/60">
      <span>
        {w.walletName} <span className="font-mono text-white/80">{shortAddr(w.address)}</span>
      </span>
      <button
        type="button"
        onClick={() => void w.disconnect()}
        className="rounded-full border border-line px-3 py-1 hover:text-white"
      >
        Disconnect
      </button>
    </div>
  );
}
