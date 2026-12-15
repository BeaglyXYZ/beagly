"use client";

import { Droplets, KeyRound, Lock, Wallet } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BottomSheet } from "@/components/bottom-sheet";
import { CARD_SURFACE } from "@/components/card/card-front";
import { SolanaLoader } from "@/components/loader/solana-loader";
import { About, Preferences } from "./profile-extras";
import { BankCard, SettingsPanel } from "./settings-panel";
import { WalletList } from "./wallet-gate";
import { useBeaglyWallet } from "./wallet-provider";

/**
 * /profile. Connected: the full panel. Not connected: the same screen, blank (a card with no
 * balance and what unlocks), with the connect sheet open over it, like Quick.
 */
export function ProfileScreen() {
  const w = useBeaglyWallet();
  const [sheet, setSheet] = useState(true);

  if (!w.ready)
    return (
      <div className="flex flex-1 items-center justify-center">
        <SolanaLoader label="Checking your wallet…" />
      </div>
    );
  if (w.connected && w.address) return <SettingsPanel />;

  return (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-6">
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-full bg-accent/12 px-3 py-1 text-[0.6875rem] font-semibold tracking-[0.14em] text-accent uppercase ring-1 ring-accent/30">
          Profile
        </span>
        <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 text-xs text-white/55">
          <span aria-hidden className="size-1.5 rounded-full bg-white/30" />
          Not connected
        </span>
      </div>

      <section className="relative" aria-label="Balance">
        <div className="opacity-60 saturate-50">
          <BankCard balance="—" number="••••" holder="No wallet" />
        </div>
        <span className="absolute top-1/2 left-1/2 grid size-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-accent ring-1 ring-accent/30 backdrop-blur">
          <Lock size={20} aria-hidden />
        </span>
      </section>

      <button
        type="button"
        onClick={() => setSheet(true)}
        className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-accent text-sm font-semibold text-ink transition-transform active:scale-[0.98] motion-reduce:transition-none"
      >
        <Wallet size={17} aria-hidden />
        Connect a wallet
      </button>

      <ul className={`flex flex-col divide-y divide-white/[0.06] ${CARD_SURFACE}`}>
        <Unlock
          icon={<Wallet size={18} aria-hidden />}
          title="Your balance"
          text="Deposit to play, withdraw anytime."
        />
        <Unlock
          icon={<KeyRound size={18} aria-hidden />}
          title="Session key"
          text="Sign once, then play with no popups."
        />
        <Unlock
          icon={<Droplets size={18} aria-hidden />}
          title="Test tUSDC"
          text="100 free tUSDC, once a day."
        />
      </ul>

      <Preferences />
      <About />

      {sheet && (
        <BottomSheet
          title="Connect a wallet"
          peek="/modes/quick.webp"
          peekRatio={1152 / 928}
          peekCut={0.56}
          peekWidth={150}
          peekFront={false}
          onClose={() => setSheet(false)}
        >
          <div className="flex flex-col gap-3 pt-1">
            <p className="text-sm text-white/60">Pick the wallet you use on Solana.</p>
            <WalletList />
          </div>
        </BottomSheet>
      )}
    </div>
  );
}

function Unlock({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <li className="flex items-center gap-3 p-3.5">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-white/45">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold text-white/80">{title}</h2>
        <p className="text-xs text-white/50">{text}</p>
      </div>
      <Lock size={14} aria-hidden className="text-white/30" />
    </li>
  );
}
