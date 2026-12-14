"use client";

import type { Signature } from "@solana/kit";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { ApiFailure, faucet, faucetStatus } from "@/lib/api";
import { explorer } from "@/lib/env";
import { shortAddr, tusdc } from "@/lib/format";
import { nowSecs } from "@/lib/solana/chain";
import { errorText, relayDeposit } from "@/lib/solana/relay";
import { newSession } from "@/lib/solana/session";
import { buildDepositTx, setSessionWithWallet, withdraw } from "@/lib/solana/tx";
import { usePlayer } from "./use-player";
import { WalletBar } from "./wallet-gate";
import { useBeaglyWallet } from "./wallet-provider";

/** "12.5" → 12_500_000n (6 decimals); null when not a positive amount. */
export function parseTusdc(text: string): bigint | null {
  const m = /^\s*(\d+)(?:[.,](\d{0,6}))?\s*$/.exec(text);
  if (!m) return null;
  const base = BigInt(m[1] ?? "0") * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
  return base > 0n ? base : null;
}

const plain = (base: bigint) => (Number(base) / 1e6).toString();
const sol = (lamports: bigint) => `${(Number(lamports) / 1e9).toFixed(4)} SOL`;
const when = (secs: number) =>
  new Date(secs * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

type Done = { text: string; signature?: string } | null;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-3xl border border-line bg-surface-2 p-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Result({ error, done }: { error: string | null; done: Done }) {
  if (error)
    return (
      <p role="alert" className="text-sm text-rug">
        {error}
      </p>
    );
  if (!done) return null;
  return (
    <p className="text-sm text-run" aria-live="polite">
      {done.text}{" "}
      {done.signature && (
        <a
          className="underline"
          href={explorer("tx", done.signature)}
          target="_blank"
          rel="noreferrer"
        >
          View on Explorer
        </a>
      )}
    </p>
  );
}

const button =
  "rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-ink transition-opacity disabled:opacity-50";
const ghost =
  "rounded-full border border-line px-4 py-2.5 text-sm font-medium transition-colors hover:bg-white/5 disabled:opacity-50";
const input =
  "w-full rounded-xl border border-line bg-background px-3 py-2.5 text-base outline-none focus:border-accent";

/**
 * The settings screen (#58): wallet, tUSDC in the wallet and in Beagly, test tUSDC faucet,
 * sponsored deposit + session key (one signature, no SOL), session status and renewal, withdraw.
 */
export function SettingsPanel() {
  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [done, setDone] = useState<Record<string, Done>>({});
  const [nextClaimAt, setNextClaimAt] = useState<number | null | undefined>(undefined);
  const [depositText, setDepositText] = useState("");
  const [withdrawText, setWithdrawText] = useState("");

  const run = async (key: string, f: () => Promise<Done>) => {
    setBusy(key);
    setErrors((e) => ({ ...e, [key]: null }));
    setDone((d) => ({ ...d, [key]: null }));
    try {
      const r = await f();
      setDone((d) => ({ ...d, [key]: r }));
    } catch (e) {
      setErrors((x) => ({ ...x, [key]: errorText(e) }));
    } finally {
      setBusy(null);
      void p.refresh();
    }
  };

  const loadFaucet = useCallback(async () => {
    if (!w.address) return;
    try {
      setNextClaimAt((await faucetStatus(w.address)).nextClaimAt);
    } catch {
      setNextClaimAt(undefined);
    }
  }, [w.address]);
  useEffect(() => {
    void loadFaucet();
  }, [loadFaucet]);

  if (!w.address || !w.signer) return <WalletBar />;
  const signer = w.signer;
  const owner = w.address;
  const walletTusdc = p.balances?.tusdc ?? null;
  const inGame = p.player?.data.balance ?? null;
  const claimLocked = typeof nextClaimAt === "number" && nextClaimAt > nowSecs();

  /** deposit + set_session through the relayer: one wallet signature, no SOL. */
  const depositWithSession = async (amount: bigint): Promise<Done> => {
    if (!p.relayer) throw new Error("The relayer is not reachable. Try again.");
    const s = await newSession(owner, nowSecs());
    const tx = await buildDepositTx({
      wallet: signer,
      relayer: p.relayer,
      amount,
      sessionKey: s.signer.address,
      expiry: s.expiry,
    });
    const r = await relayDeposit(tx);
    return {
      text: `Deposited ${tusdc(amount.toString())}. Session key ready until ${when(Number(s.expiry))}.`,
      signature: r.signature,
    };
  };

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <WalletBar />
      <h1 className="text-2xl font-semibold">Wallet and settings</h1>
      <p className="rounded-2xl border border-accent/30 bg-accent/10 p-3 text-sm text-white/80">
        tUSDC is a test token on Solana devnet. It has no value and cannot be bought or sold.
      </p>

      <Section title="Balances">
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-xs text-white/50">In your wallet</dt>
            <dd className="m-0 text-lg font-semibold">
              {walletTusdc === null ? "—" : tusdc(walletTusdc.toString())}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-white/50">In Beagly (ready to play)</dt>
            <dd className="m-0 text-lg font-semibold">
              {p.loading && !p.balances
                ? "—"
                : inGame === null
                  ? tusdc("0")
                  : tusdc(inGame.toString())}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-white/50">SOL in your wallet</dt>
            <dd className="m-0 text-sm">{p.balances ? sol(p.balances.lamports) : "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-white/50">Player account</dt>
            <dd className="m-0 text-sm">
              {p.player ? (
                <a
                  className="font-mono underline decoration-white/30"
                  href={explorer("address", p.player.address)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shortAddr(p.player.address)}
                </a>
              ) : p.loading ? (
                "—"
              ) : (
                "Opens with your first deposit"
              )}
            </dd>
          </div>
        </dl>
        {p.error && (
          <p role="alert" className="text-sm text-rug">
            Could not read devnet: {p.error}{" "}
            <button type="button" className="underline" onClick={() => void p.refresh()}>
              Retry
            </button>
          </p>
        )}
      </Section>

      <Section title="1. Get test tUSDC">
        <p className="text-sm text-white/65">
          Free test tokens sent to your wallet. One claim per wallet, then a wait.
        </p>
        <button
          type="button"
          className={button}
          disabled={busy !== null || claimLocked}
          onClick={() =>
            run("faucet", async () => {
              try {
                const r = await faucet(owner);
                setNextClaimAt(r.nextClaimAt);
                return { text: `Sent ${tusdc(r.amount)} to your wallet.`, signature: r.signature };
              } catch (e) {
                const at = (e as ApiFailure).body as { nextClaimAt?: number } | undefined;
                if (e instanceof ApiFailure && at?.nextClaimAt) setNextClaimAt(at.nextClaimAt);
                throw e;
              }
            })
          }
        >
          {busy === "faucet" ? "Sending…" : "Get test tUSDC"}
        </button>
        {claimLocked && (
          <p className="text-xs text-white/55">Next claim: {when(nextClaimAt as number)}</p>
        )}
        <Result error={errors.faucet ?? null} done={done.faucet ?? null} />
      </Section>

      <Section title="2. Deposit and start playing">
        <p className="text-sm text-white/65">
          Moves tUSDC from your wallet into Beagly and creates a session key in this browser. You
          sign once; after that each prediction needs no popup and no SOL. Beagly pays the network
          fee.
        </p>
        <label className="flex flex-col gap-1 text-xs text-white/55">
          Amount (tUSDC)
          <input
            className={input}
            inputMode="decimal"
            placeholder={walletTusdc ? plain(walletTusdc) : "0"}
            value={depositText}
            onChange={(e) => setDepositText(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={button}
          disabled={busy !== null || !walletTusdc}
          onClick={() =>
            run("deposit", async () => {
              const amount = depositText ? parseTusdc(depositText) : walletTusdc;
              if (!amount) throw new Error("Enter an amount above 0.");
              if (walletTusdc !== null && amount > walletTusdc)
                throw new Error("That is more tUSDC than your wallet holds.");
              const r = await depositWithSession(amount);
              setDepositText("");
              return r;
            })
          }
        >
          {busy === "deposit" ? "Check your wallet…" : "Deposit"}
        </button>
        {walletTusdc === 0n && (
          <p className="text-xs text-white/55">Your wallet has no tUSDC yet: use step 1.</p>
        )}
        <Result error={errors.deposit ?? null} done={done.deposit ?? null} />
      </Section>

      <Section title="Session key">
        <p className="text-sm">
          {p.loading && !p.balances
            ? "—"
            : p.sessionStatus === "active"
              ? `Active in this browser until ${when(p.sessionExpiry ?? 0)}.`
              : p.sessionStatus === "expired"
                ? "Expired. Renew it to keep playing."
                : p.sessionStatus === "elsewhere"
                  ? "Your session key lives in another browser. Renew to play here."
                  : "None yet. It is created with your deposit."}
        </p>
        <p className="text-xs text-white/55">
          It stays in this browser and can only make predictions from your Beagly balance. It can
          never withdraw.
        </p>
        {p.player && (
          <button
            type="button"
            className={ghost}
            disabled={busy !== null}
            onClick={() =>
              run("session", async () => {
                // With tUSDC in the wallet, renewing rides on a sponsored deposit of up to 1 tUSDC
                // (no SOL): the relayer only sponsors deposit + set_session together.
                if (walletTusdc && walletTusdc > 0n)
                  return depositWithSession(walletTusdc < 1_000_000n ? walletTusdc : 1_000_000n);
                const s = await newSession(owner, nowSecs());
                const sig: Signature = await setSessionWithWallet(
                  signer,
                  s.signer.address,
                  s.expiry,
                );
                return {
                  text: `Session key ready until ${when(Number(s.expiry))}.`,
                  signature: sig,
                };
              })
            }
          >
            {busy === "session" ? "Check your wallet…" : "Renew session key"}
          </button>
        )}
        {p.player && (
          <p className="text-xs text-white/55">
            {walletTusdc && walletTusdc > 0n
              ? "Renewing moves up to 1 tUSDC from your wallet into Beagly and needs no SOL."
              : "With no tUSDC in your wallet, renewing is paid by your wallet: it needs a little devnet SOL."}
          </p>
        )}
        <Result error={errors.session ?? null} done={done.session ?? null} />
      </Section>

      {p.player && (
        <Section title="Withdraw">
          <p className="text-sm text-white/65">
            Sends tUSDC from Beagly back to your wallet. Your main wallet signs, and it pays a small
            devnet SOL network fee (about 0.000005 SOL): Beagly cannot pay this one.
          </p>
          {p.balances?.lamports === 0n && (
            <p className="text-xs text-white/55">
              Your wallet has no devnet SOL. Get some free at{" "}
              <a
                className="text-accent underline"
                href="https://faucet.solana.com"
                target="_blank"
                rel="noreferrer"
              >
                faucet.solana.com
              </a>
              .
            </p>
          )}
          <label className="flex flex-col gap-1 text-xs text-white/55">
            Amount (tUSDC)
            <input
              className={input}
              inputMode="decimal"
              placeholder={inGame ? plain(inGame) : "0"}
              value={withdrawText}
              onChange={(e) => setWithdrawText(e.target.value)}
            />
          </label>
          <button
            type="button"
            className={ghost}
            disabled={busy !== null || !inGame}
            onClick={() =>
              run("withdraw", async () => {
                const amount = withdrawText ? parseTusdc(withdrawText) : inGame;
                if (!amount) throw new Error("Enter an amount above 0.");
                if (inGame !== null && amount > inGame)
                  throw new Error("That is more than your Beagly balance.");
                const sig = await withdraw(signer, amount);
                setWithdrawText("");
                return { text: `Withdrew ${tusdc(amount.toString())}.`, signature: sig };
              })
            }
          >
            {busy === "withdraw" ? "Check your wallet…" : "Withdraw to wallet"}
          </button>
          <Result error={errors.withdraw ?? null} done={done.withdraw ?? null} />
        </Section>
      )}
    </div>
  );
}
