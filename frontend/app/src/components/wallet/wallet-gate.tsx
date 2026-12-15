"use client";

import { ExternalLink, FlaskConical } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { AlertDialog } from "@/components/alert-dialog";
import { CARD_SURFACE } from "@/components/card/card-front";
import { shortAddr } from "@/lib/format";
import { errorText } from "@/lib/solana/relay";
import { useBeaglyWallet } from "./wallet-provider";

const INSTALL = [
  { name: "Phantom", href: "https://phantom.com/download" },
  { name: "Solflare", href: "https://solflare.com/download" },
  { name: "Backpack", href: "https://backpack.app/download" },
] as const;

/** Beagly's pose per screen (transparent art from the landing's Modes, WebP with an AVIF twin). */
const ART = {
  quick: "/modes/quick.webp",
  royale: "/modes/royale.webp",
  idle: "/modes/idle.webp",
} as const;

const STEPS = ["Connect", "Get test tUSDC", "Deposit and play"] as const;

/**
 * Renders `children` once a wallet is connected; until then asks the player to connect one:
 * Beagly, why a wallet is needed, the three steps to play, the wallets found in this browser
 * (or where to get one) and a note that it all runs on devnet. Needs a <WalletProvider> above it.
 */
export function WalletGate({
  children,
  reason = "You play with test tUSDC. It's free and has no real value.",
  art = "idle",
  steps = true,
}: {
  children: ReactNode;
  reason?: string;
  art?: keyof typeof ART;
  /** The three steps to play; off where they do not apply (admin). */
  steps?: boolean;
}) {
  const w = useBeaglyWallet();
  if (!w.ready)
    return (
      <p className="px-6 py-10 text-center text-sm text-white/60" aria-live="polite">
        Checking your wallet…
      </p>
    );
  if (w.connected) return children;

  const pose = ART[art];
  return (
    <section className="flex flex-col gap-5 px-4 pt-1 pb-6">
      <header className="flex flex-col items-center text-center">
        <div className="relative">
          <div
            aria-hidden
            className="absolute inset-x-0 top-1/2 -z-10 mx-auto size-48 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(255_181_71/0.22),transparent)]"
          />
          <picture>
            <source type="image/avif" srcSet={pose.replace(/\.webp$/, ".avif")} />
            <img src={pose} alt="" width={928} height={1152} className="h-44 w-auto" />
          </picture>
        </div>
        <h1 className="mt-2 text-[1.75rem] leading-tight font-bold tracking-tight">
          Connect a wallet
        </h1>
        <p className="mt-1.5 max-w-xs text-sm leading-snug text-white/60">{reason}</p>
      </header>

      {steps && (
        <ol className="grid grid-cols-3 gap-2">
          {STEPS.map((t, i) => (
            <li
              key={t}
              className={`flex flex-col items-center gap-1.5 rounded-2xl px-2 py-3 text-center ${
                i === 0 ? "bg-accent/12 ring-1 ring-accent/30" : "bg-white/[0.04]"
              }`}
            >
              <span
                className={`grid size-6 place-items-center rounded-full text-xs font-bold ${
                  i === 0 ? "bg-accent text-ink" : "bg-white/10 text-white/60"
                }`}
              >
                {i + 1}
              </span>
              <span
                className={`text-[0.6875rem] leading-tight ${i === 0 ? "text-white" : "text-white/55"}`}
              >
                {t}
              </span>
            </li>
          ))}
        </ol>
      )}

      <WalletList />
    </section>
  );
}

/**
 * The wallets found in this browser, each with a Connect button (or where to get one), and the
 * devnet note. Used by the wallet gate and by Quick's setup sheet.
 */
export function WalletList() {
  const w = useBeaglyWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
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
                className={`flex w-full items-center gap-3 p-3 text-left transition-transform active:scale-[0.99] disabled:opacity-60 motion-reduce:transition-none ${CARD_SURFACE}`}
              >
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/[0.06]">
                  {/* biome-ignore lint/performance/noImgElement: wallet icons are data: URIs */}
                  <img src={wallet.icon} alt="" width={28} height={28} className="rounded-md" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{wallet.name}</span>
                  <span className="flex items-center gap-1.5 text-xs text-white/50">
                    <span aria-hidden className="size-1.5 rounded-full bg-run" />
                    {busy === wallet.name ? "Connecting…" : "Installed"}
                  </span>
                </span>
                {busy === wallet.name ? (
                  <span
                    aria-hidden
                    className="size-5 rounded-full border-2 border-accent/30 border-t-accent motion-safe:animate-spin"
                  />
                ) : (
                  <span className="rounded-full bg-accent px-3.5 py-1.5 text-xs font-semibold text-ink">
                    Connect
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className={`p-4 ${CARD_SURFACE}`}>
          <p className="font-semibold">No wallet found</p>
          <p className="mt-1 text-sm text-white/60">Install one of these, then reload.</p>
          <ul className="mt-3 grid grid-cols-3 gap-2">
            {INSTALL.map((x) => (
              <li key={x.name}>
                <a
                  href={x.href}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-10 items-center justify-center gap-1 rounded-full border border-white/10 text-xs font-medium text-white/85 hover:bg-white/6"
                >
                  {x.name}
                  <ExternalLink size={12} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="flex gap-3 rounded-2xl border border-accent/20 bg-accent/[0.06] p-3.5 text-xs leading-relaxed text-white/65">
        <FlaskConical size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
        <span>
          Switch your wallet to Solana <span className="font-semibold text-white/85">devnet</span>.
          You won't need any SOL.
        </span>
      </p>
      {error && <AlertDialog message={error} onClose={() => setError(null)} />}
    </div>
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
        className="border border-white/12 px-2.5 py-1 hover:bg-white/[0.06] hover:text-white"
      >
        Disconnect
      </button>
    </div>
  );
}
