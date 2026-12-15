"use client";

import { Check } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { AlertDialog } from "@/components/alert-dialog";
import type { PlayerState } from "@/components/wallet/use-player";
import { WalletList } from "@/components/wallet/wallet-gate";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import { ApiFailure, faucet, faucetStatus } from "@/lib/api";
import { shortAddr, tusdc } from "@/lib/format";
import { nowSecs } from "@/lib/solana/chain";
import { errorText, relayDeposit } from "@/lib/solana/relay";
import { newSession } from "@/lib/solana/session";
import { buildDepositTx, setSessionWithWallet } from "@/lib/solana/tx";

const when = (secs: number) =>
  new Date(secs * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * The three steps before Quick can be played, in its setup sheet: connect a wallet, get test
 * tUSDC from the faucet, deposit it (one signature that also sets the session key, no SOL).
 * Each step opens when the one before is done; a returning player with an expired session only
 * renews it.
 */
export function QuickSetup({
  player: p,
  stake,
}: {
  player: PlayerState & { refresh: () => Promise<void> };
  stake: bigint | null;
}) {
  const w = useBeaglyWallet();
  const [busy, setBusy] = useState<"faucet" | "deposit" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nextClaimAt, setNextClaimAt] = useState<number | null>(null);

  const loadFaucet = useCallback(async () => {
    if (!w.address) return;
    try {
      setNextClaimAt((await faucetStatus(w.address)).nextClaimAt);
    } catch {
      setNextClaimAt(null);
    }
  }, [w.address]);
  useEffect(() => {
    void loadFaucet();
  }, [loadFaucet]);

  const walletTusdc = p.balances?.tusdc ?? 0n;
  const inGame = p.player?.data.balance ?? 0n;
  const enough = stake !== null && inGame >= stake;
  const connected = Boolean(w.connected && w.address);
  const funded = connected && (walletTusdc > 0n || enough);
  const renewOnly = enough && p.sessionStatus !== "active";
  const claimLocked = nextClaimAt !== null && nextClaimAt > nowSecs();

  const run = async (key: "faucet" | "deposit", f: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
      void p.refresh();
    }
  };

  const getTusdc = () =>
    run("faucet", async () => {
      if (!w.address) return;
      try {
        const r = await faucet(w.address);
        setNextClaimAt(r.nextClaimAt);
      } catch (e) {
        const at = (e as ApiFailure).body as { nextClaimAt?: number } | undefined;
        if (e instanceof ApiFailure && at?.nextClaimAt) setNextClaimAt(at.nextClaimAt);
        throw e;
      }
    });

  /** deposit + set_session through the relayer: one wallet signature, no SOL. */
  const deposit = () =>
    run("deposit", async () => {
      if (!w.address || !w.signer) return;
      const s = await newSession(w.address, nowSecs());
      if (walletTusdc > 0n) {
        if (!p.relayer) throw new Error("Beagly's relayer is not reachable. Try again.");
        const tx = await buildDepositTx({
          wallet: w.signer,
          relayer: p.relayer,
          // Renewing only needs a little; a first deposit moves everything in the wallet.
          amount: renewOnly && walletTusdc > 1_000_000n ? 1_000_000n : walletTusdc,
          sessionKey: s.signer.address,
          expiry: s.expiry,
        });
        await relayDeposit(tx);
      } else {
        // Nothing in the wallet to ride on a sponsored deposit: the wallet pays (a little SOL).
        await setSessionWithWallet(w.signer, s.signer.address, s.expiry);
      }
    });

  const step3Title = renewOnly ? "Renew your session" : "Deposit";
  const step3Text = renewOnly
    ? "Your session key expired or lives in another browser. Sign once to play from here."
    : "Move your tUSDC into Beagly. You sign once. After that, no popups and no SOL.";

  return (
    <div className="flex flex-col gap-2.5">
      <Step n={1} title="Connect" done={connected} active={!connected}>
        {connected ? (
          <p className="text-xs text-white/55">
            {w.walletName}{" "}
            <span className="font-mono text-white/75">{shortAddr(w.address ?? "")}</span>
          </p>
        ) : (
          <>
            <p className="text-xs text-white/55">Pick the wallet you use on Solana.</p>
            <div className="mt-3">
              <WalletList />
            </div>
          </>
        )}
      </Step>

      <Step n={2} title="Get test tUSDC" done={funded} active={connected && !funded}>
        <p className="text-xs text-white/55">
          {funded
            ? `${tusdc((walletTusdc + inGame).toString())} ready.`
            : claimLocked
              ? `You claimed already. Next claim ${when(nextClaimAt as number)}.`
              : "Free test tokens, sent to your wallet."}
        </p>
        {connected && !funded && (
          <ActionButton
            busy={busy === "faucet"}
            disabled={busy !== null || claimLocked}
            onClick={getTusdc}
          >
            {busy === "faucet" ? "Sending…" : "Get test tUSDC"}
          </ActionButton>
        )}
      </Step>

      <Step n={3} title={step3Title} done={false} active={funded}>
        <p className="text-xs text-white/55">{step3Text}</p>
        {funded && (
          <ActionButton busy={busy === "deposit"} disabled={busy !== null} onClick={deposit}>
            {busy === "deposit"
              ? "Check your wallet…"
              : renewOnly
                ? "Renew session"
                : `Deposit ${tusdc(walletTusdc.toString())}`}
          </ActionButton>
        )}
        {funded && renewOnly && walletTusdc === 0n && (
          <p className="mt-2 text-[0.6875rem] text-white/45">
            Your wallet has no tUSDC, so it pays this fee itself: it needs a little devnet SOL.
          </p>
        )}
      </Step>

      {error && <AlertDialog message={error} onClose={() => setError(null)} />}
    </div>
  );
}

function Step({
  n,
  title,
  done,
  active,
  children,
}: {
  n: number;
  title: string;
  done: boolean;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={`flex gap-3 rounded-2xl p-3.5 transition-colors duration-300 motion-reduce:transition-none ${
        active ? "bg-accent/[0.08] ring-1 ring-accent/30" : "bg-white/[0.035]"
      }`}
    >
      <span
        className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${
          done ? "bg-run/15 text-run" : active ? "bg-accent text-ink" : "bg-white/10 text-white/50"
        }`}
      >
        {done ? <Check size={14} strokeWidth={2.8} aria-label="Done" /> : n}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <h3 className={`text-sm font-semibold ${active || done ? "text-white" : "text-white/55"}`}>
          {title}
        </h3>
        <div className="mt-0.5">{children}</div>
      </div>
    </section>
  );
}

function ActionButton({
  busy,
  disabled,
  onClick,
  children,
}: {
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="mt-3 inline-flex h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-ink transition-transform active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none"
    >
      {busy && (
        <span
          aria-hidden
          className="size-4 rounded-full border-2 border-ink/30 border-t-ink motion-safe:animate-spin"
        />
      )}
      {children}
    </button>
  );
}
