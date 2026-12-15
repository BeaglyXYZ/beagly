"use client";

import type { Signature } from "@solana/kit";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Droplets,
  ExternalLink,
  FlaskConical,
  KeyRound,
  LogOut,
  Nfc,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { AlertDialog, AlertWhen } from "@/components/alert-dialog";
import { BottomSheet } from "@/components/bottom-sheet";
import { CARD_SURFACE } from "@/components/card/card-front";
import { IconCopy } from "@/components/reveal/reveal-view";
import { ApiFailure, faucet, faucetStatus } from "@/lib/api";
import { explorer } from "@/lib/env";
import { shortAddr, tusdc } from "@/lib/format";
import { nowSecs } from "@/lib/solana/chain";
import { errorText, relayDeposit } from "@/lib/solana/relay";
import { newSession } from "@/lib/solana/session";
import { buildDepositTx, setSessionWithWallet, withdraw } from "@/lib/solana/tx";
import { About, Preferences } from "./profile-extras";
import { usePlayer } from "./use-player";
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
type Sheet = "deposit" | "withdraw" | null;

const PEEK = {
  peek: "/modes/idle.webp",
  peekRatio: 1152 / 928,
  peekCut: 0.56,
  peekWidth: 150,
  peekFront: false,
} as const;

/**
 * Profile (#58): the Beagly balance up top with Deposit and Withdraw (each in a bottom sheet), the
 * session key, the test tUSDC faucet, and the wallet with its player account. Deposit sets the
 * session key in the same signature, with no SOL.
 */
export function SettingsPanel() {
  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [done, setDone] = useState<Record<string, Done>>({});
  const [nextClaimAt, setNextClaimAt] = useState<number | null | undefined>(undefined);
  const [sheet, setSheet] = useState<Sheet>(null);

  const run = async (key: string, f: () => Promise<Done>) => {
    setBusy(key);
    setErrors((e) => ({ ...e, [key]: null }));
    setDone((d) => ({ ...d, [key]: null }));
    try {
      const r = await f();
      setDone((d) => ({ ...d, [key]: r }));
      return true;
    } catch (e) {
      setErrors((x) => ({ ...x, [key]: errorText(e) }));
      return false;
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

  if (!w.address || !w.signer) return null;
  const signer = w.signer;
  const owner = w.address;
  const reading = p.loading && !p.balances;
  const walletTusdc = p.balances?.tusdc ?? null;
  const inGame = reading ? null : (p.player?.data.balance ?? 0n);
  const claimLocked = typeof nextClaimAt === "number" && nextClaimAt > nowSecs();

  /** deposit + set_session through the relayer: one wallet signature, no SOL. */
  const depositWithSession = async (amount: bigint): Promise<Done> => {
    if (!p.relayer) throw new Error("Beagly's relayer is not reachable. Try again.");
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
      text: `Deposited ${tusdc(amount.toString())}. You can play until ${when(Number(s.expiry))}.`,
      signature: r.signature,
    };
  };

  const getTusdc = () =>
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
    });

  const renew = () =>
    run("session", async () => {
      // With tUSDC in the wallet, renewing rides on a sponsored deposit of up to 1 tUSDC
      // (no SOL): the relayer only sponsors deposit + set_session together.
      if (walletTusdc && walletTusdc > 0n)
        return depositWithSession(walletTusdc < 1_000_000n ? walletTusdc : 1_000_000n);
      const s = await newSession(owner, nowSecs());
      const sig: Signature = await setSessionWithWallet(signer, s.signer.address, s.expiry);
      return { text: `You can play until ${when(Number(s.expiry))}.`, signature: sig };
    });

  const failed = Object.entries(errors).find((e): e is [string, string] => Boolean(e[1]));
  const session = sessionLine(p.sessionStatus, p.sessionExpiry, reading);

  return (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-6">
      {/* Badge and wallet on one line, like Royale. */}
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-full bg-accent/12 px-3 py-1 text-[0.6875rem] font-semibold tracking-[0.14em] text-accent uppercase ring-1 ring-accent/30">
          Profile
        </span>
        <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 text-xs">
          <span aria-hidden className="size-1.5 rounded-full bg-run" />
          <span className="text-white/60">{w.walletName}</span>
          <span className="font-mono text-white/85">{shortAddr(owner)}</span>
        </span>
      </div>

      {/* The balance as a bank card: brand, chip, balance, wallet number and holder. */}
      <section className="flex flex-col gap-3" aria-label="Balance">
        <BankCard
          balance={inGame === null ? <Bar w="w-36" h="h-8" /> : tusdc(inGame.toString())}
          number={owner.slice(-4)}
          holder={w.walletName ?? "Wallet"}
        />

        {/* What sits outside the card: the wallet's own balances. */}
        <dl className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-2xl bg-white/[0.04] px-3.5 py-2.5 ring-1 ring-white/[0.06]">
            <dt className="text-white/45">In your wallet</dt>
            <dd className="m-0 mt-0.5 text-sm font-semibold tabular-nums">
              {walletTusdc === null ? <Bar w="w-16" /> : tusdc(walletTusdc.toString())}
            </dd>
          </div>
          <div className="rounded-2xl bg-white/[0.04] px-3.5 py-2.5 ring-1 ring-white/[0.06]">
            <dt className="text-white/45">Devnet SOL</dt>
            <dd className="m-0 mt-0.5 text-sm font-semibold tabular-nums">
              {p.balances ? sol(p.balances.lamports) : <Bar w="w-16" />}
            </dd>
          </div>
        </dl>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy !== null || !walletTusdc}
            onClick={() => setSheet("deposit")}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-accent text-sm font-semibold text-ink transition-transform active:scale-[0.98] disabled:opacity-45 motion-reduce:transition-none"
          >
            <ArrowDownToLine size={16} aria-hidden />
            Deposit
          </button>
          <button
            type="button"
            disabled={busy !== null || !inGame}
            onClick={() => setSheet("withdraw")}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] text-sm font-semibold transition-colors hover:bg-white/[0.08] disabled:opacity-45"
          >
            <ArrowUpFromLine size={16} aria-hidden />
            Withdraw
          </button>
        </div>
        {walletTusdc === 0n && !inGame && (
          <p className="text-xs text-white/55">
            Nothing to deposit yet. Get free test tUSDC below.
          </p>
        )}
        {(done.deposit || done.withdraw) && <Result done={done.deposit ?? done.withdraw ?? null} />}
      </section>

      {/* Session key and faucet, as rows. */}
      <ul className={`flex flex-col divide-y divide-white/[0.06] ${CARD_SURFACE}`}>
        <Row
          icon={<KeyRound size={18} aria-hidden />}
          title="Session key"
          text={session.text}
          dot={session.dot}
          action={
            p.player && p.sessionStatus !== "active" ? (
              <SmallButton busy={busy === "session"} disabled={busy !== null} onClick={renew}>
                Renew
              </SmallButton>
            ) : null
          }
        >
          {done.session && <Result done={done.session} />}
        </Row>
        <Row
          icon={<Droplets size={18} aria-hidden />}
          title="Test tUSDC"
          text={
            claimLocked
              ? `Claimed. Next claim ${when(nextClaimAt as number)}.`
              : "100 free tUSDC, once a day."
          }
          action={
            <SmallButton
              busy={busy === "faucet"}
              disabled={busy !== null || claimLocked}
              onClick={getTusdc}
            >
              Get
            </SmallButton>
          }
        >
          {done.faucet && <Result done={done.faucet} />}
        </Row>
      </ul>

      {/* The wallet and the on-chain player account. */}
      <section className="flex flex-col gap-2" aria-labelledby="account">
        <h2 id="account" className="text-sm font-semibold">
          Account
        </h2>
        <dl className={`flex flex-col divide-y divide-white/[0.06] text-sm ${CARD_SURFACE}`}>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <dt className="text-white/55">Wallet</dt>
            <dd className="m-0 flex items-center gap-2">
              <code className="text-white/85" title={owner}>
                {shortAddr(owner)}
              </code>
              <IconCopy value={owner} label="wallet address" />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <dt className="text-white/55">Player account</dt>
            <dd className="m-0 flex items-center gap-2">
              {p.player ? (
                <a
                  className="inline-flex items-center gap-1.5 text-white/85 hover:text-white"
                  href={explorer("address", p.player.address)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <code>{shortAddr(p.player.address)}</code>
                  <ExternalLink size={13} aria-hidden className="text-white/50" />
                </a>
              ) : reading ? (
                <Bar w="w-24" />
              ) : (
                <span className="text-xs text-white/50">Opens with your first deposit</span>
              )}
            </dd>
          </div>
          <div className="px-2 py-1.5">
            <button
              type="button"
              onClick={() => void w.disconnect()}
              className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm text-rug transition-colors hover:bg-rug/[0.08]"
            >
              <LogOut size={16} aria-hidden />
              Disconnect
            </button>
          </div>
        </dl>
      </section>

      <p className="flex gap-3 rounded-2xl border border-accent/20 bg-accent/[0.06] p-3.5 text-xs leading-relaxed text-white/65">
        <FlaskConical size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
        <span>
          tUSDC is a test token on Solana{" "}
          <span className="font-semibold text-white/85">devnet</span>. It has no value and can't be
          bought or sold.
        </span>
      </p>

      <Preferences />
      <About />

      {/* Every failed action, and a failed devnet read, as one dialog in the middle. */}
      {failed ? (
        <AlertDialog
          message={failed[1]}
          onClose={() => setErrors((e) => ({ ...e, [failed[0]]: null }))}
        />
      ) : (
        <AlertWhen
          message={p.error && `Could not read devnet. ${p.error}`}
          action={{ label: "Try again", run: () => void p.refresh() }}
        />
      )}

      {sheet === "deposit" && (
        <BottomSheet title="Deposit" {...PEEK} onClose={() => setSheet(null)}>
          {(close) => (
            <AmountForm
              from="In your wallet"
              max={walletTusdc ?? 0n}
              note="You sign once. Beagly pays the network fee, and your session key is set at the same time, so playing needs no more popups."
              cta="Deposit"
              busy={busy === "deposit"}
              onSubmit={async (amount) => {
                if (await run("deposit", () => depositWithSession(amount))) close();
              }}
            />
          )}
        </BottomSheet>
      )}

      {sheet === "withdraw" && (
        <BottomSheet title="Withdraw" {...PEEK} onClose={() => setSheet(null)}>
          {(close) => (
            <AmountForm
              from="In Beagly"
              max={inGame ?? 0n}
              note={
                p.balances?.lamports === 0n ? (
                  <>
                    Your wallet signs and pays a tiny fee (about 0.000005 SOL), and it has no devnet
                    SOL. Get some free at{" "}
                    <a
                      className="text-accent underline"
                      href="https://faucet.solana.com"
                      target="_blank"
                      rel="noreferrer"
                    >
                      faucet.solana.com
                    </a>
                    .
                  </>
                ) : (
                  "Your wallet signs and pays a tiny fee, about 0.000005 devnet SOL."
                )
              }
              cta="Withdraw to wallet"
              busy={busy === "withdraw"}
              onSubmit={async (amount) => {
                const ok = await run("withdraw", async () => {
                  const sig = await withdraw(signer, amount);
                  return { text: `Withdrew ${tusdc(amount.toString())}.`, signature: sig };
                });
                if (ok) close();
              }}
            />
          )}
        </BottomSheet>
      )}
    </div>
  );
}

function sessionLine(
  status: ReturnType<typeof usePlayer>["sessionStatus"],
  expiry: number | null,
  reading: boolean,
): { text: string; dot: string } {
  if (reading) return { text: "Checking…", dot: "bg-white/25" };
  switch (status) {
    case "active":
      return { text: `Active until ${when(expiry ?? 0)}`, dot: "bg-run" };
    case "expired":
      return { text: "Expired. Renew to keep playing.", dot: "bg-rug" };
    case "elsewhere":
      return { text: "Set in another browser. Renew to play here.", dot: "bg-accent" };
    default:
      return { text: "Set with your first deposit.", dot: "bg-white/25" };
  }
}

/** An amount field with a Max chip, a note and the confirm button, for the sheets. */
function AmountForm({
  from,
  max,
  note,
  cta,
  busy,
  onSubmit,
}: {
  from: string;
  max: bigint;
  note: ReactNode;
  cta: string;
  busy: boolean;
  onSubmit: (amount: bigint) => void;
}) {
  const [text, setText] = useState(plain(max));
  const amount = parseTusdc(text);
  const tooMuch = amount !== null && amount > max;
  const [warn, setWarn] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        if (!amount) return setWarn("Enter an amount above 0.");
        if (tooMuch)
          return setWarn(`That's more than you have. The most is ${tusdc(max.toString())}.`);
        onSubmit(amount);
      }}
    >
      <div className={`p-4 ${CARD_SURFACE}`}>
        <div className="flex items-center justify-between text-xs text-white/55">
          <label htmlFor="amount">Amount</label>
          <span>
            {from}{" "}
            <span className="font-semibold text-white/80 tabular-nums">
              {tusdc(max.toString())}
            </span>
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <input
            id="amount"
            inputMode="decimal"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-3xl font-bold tracking-tight tabular-nums outline-none placeholder:text-white/25"
            placeholder="0"
          />
          <span className="text-sm font-semibold text-white/50">tUSDC</span>
          <button
            type="button"
            onClick={() => setText(plain(max))}
            className="rounded-full bg-accent/12 px-2.5 py-1 text-xs font-semibold text-accent ring-1 ring-accent/30"
          >
            Max
          </button>
        </div>
      </div>
      <p className="text-xs leading-relaxed text-white/55">{note}</p>
      {warn && <AlertDialog tone="warning" message={warn} onClose={() => setWarn(null)} />}
      <button
        type="submit"
        disabled={busy}
        className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-accent text-sm font-semibold text-ink transition-transform active:scale-[0.98] disabled:opacity-45 motion-reduce:transition-none"
      >
        {busy && (
          <span
            aria-hidden
            className="size-4 rounded-full border-2 border-ink/30 border-t-ink motion-safe:animate-spin"
          />
        )}
        {busy ? "Check your wallet…" : cta}
      </button>
    </form>
  );
}

function Row({
  icon,
  title,
  text,
  dot,
  action,
  children,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  dot?: string;
  action: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 p-3.5">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-accent">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="flex items-center gap-1.5 text-xs text-white/55">
            {dot && <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot}`} />}
            {text}
          </p>
        </div>
        {action}
      </div>
      {children}
    </li>
  );
}

function SmallButton({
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
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3.5 text-xs font-semibold text-ink transition-transform active:scale-[0.97] disabled:opacity-45 motion-reduce:transition-none"
    >
      {busy && (
        <span
          aria-hidden
          className="size-3 rounded-full border-2 border-ink/30 border-t-ink motion-safe:animate-spin"
        />
      )}
      {children}
    </button>
  );
}

/**
 * The Beagly balance drawn as a bank card: brand, devnet badge, contact chip, the balance, the
 * wallet's last four characters as the card number and the wallet name as the holder, with
 * Beagly as the card art. Also shown, blank, on the Profile connect screen.
 */
export function BankCard({
  balance,
  number,
  holder,
}: {
  balance: ReactNode;
  number: string;
  holder: string;
}) {
  return (
    <div className="relative isolate aspect-[1.586] overflow-hidden rounded-[1.375rem] p-5 shadow-[inset_0_1px_0_rgb(255_255_255/0.14),0_28px_56px_-18px_rgb(0_0_0/0.9),0_0_0_1px_rgb(255_181_71/0.18)] [background:radial-gradient(90%_70%_at_100%_0%,rgb(255_181_71/0.32),transparent_60%),radial-gradient(70%_60%_at_0%_100%,rgb(255_181_71/0.10),transparent_70%),linear-gradient(135deg,#2b2112_0%,#17130e_48%,#0d0d11_100%)]">
      {/* Fine diagonal lines and a light sheen, like printed card stock. */}
      <div
        aria-hidden
        className="absolute inset-0 -z-10 opacity-[0.07] [background:repeating-linear-gradient(135deg,#fff_0_1px,transparent_1px_7px)]"
      />
      <div
        aria-hidden
        className="absolute -inset-x-10 -top-1/2 -z-10 h-full rotate-[-12deg] bg-gradient-to-b from-white/[0.07] to-transparent"
      />
      <picture>
        <source type="image/avif" srcSet="/modes/idle.avif" />
        <img
          src="/modes/idle.webp"
          alt=""
          width={928}
          height={1152}
          className="pointer-events-none absolute -right-4 -bottom-3 -z-10 h-[88%] w-auto drop-shadow-[0_8px_20px_rgb(0_0_0/0.6)]"
        />
      </picture>

      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between">
          <span className="text-lg font-black tracking-tight">Beagly</span>
          <span className="rounded-full bg-black/30 px-2 py-0.5 text-[0.625rem] font-semibold tracking-[0.16em] text-accent uppercase ring-1 ring-accent/30">
            Devnet
          </span>
        </div>

        <div className="mt-3 flex items-center gap-2.5">
          <Chip />
          <Nfc size={20} aria-hidden className="text-white/45" />
        </div>

        <div className="mt-auto">
          <h1 className="text-[0.6875rem] tracking-wide text-white/55 uppercase">Ready to play</h1>
          <p className="mt-0.5 text-[1.875rem] leading-none font-bold tracking-tight tabular-nums">
            {balance}
          </p>
          <div className="mt-3 flex items-end justify-between gap-3 pr-24">
            <div className="min-w-0">
              <p className="font-mono text-[0.8125rem] tracking-[0.18em] text-white/80">
                •••• {number}
              </p>
              <p className="mt-0.5 truncate text-[0.625rem] tracking-[0.16em] text-white/50 uppercase">
                {holder}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The gold contact chip of a bank card, drawn in CSS. */
function Chip() {
  return (
    <span
      aria-hidden
      className="relative block h-7 w-9 overflow-hidden rounded-md bg-[linear-gradient(135deg,#f3d58a,#c9973a_55%,#f0cf7d)] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.25)]"
    >
      <span className="absolute inset-y-0 left-1/3 w-px bg-black/25" />
      <span className="absolute inset-y-0 right-1/3 w-px bg-black/25" />
      <span className="absolute inset-x-0 top-1/2 h-px bg-black/25" />
      <span className="absolute top-1/2 left-1/2 h-3 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-black/25" />
    </span>
  );
}

/** A pulsing placeholder the size of the value it waits for. */
function Bar({ w, h = "h-3" }: { w: string; h?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block rounded-full bg-white/10 align-middle motion-safe:animate-pulse ${w} ${h}`}
    />
  );
}

function Result({ done }: { done: Done }) {
  if (!done) return null;
  return (
    <p className="text-xs text-run" aria-live="polite">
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
