"use client";

import { FlaskConical, LogOut, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AlertDialog, AlertWhen } from "@/components/alert-dialog";
import { WalletGate } from "@/components/wallet/wallet-gate";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import {
  type AdminSession,
  adminErrorText,
  adminReads,
  forgetSession,
  loadSession,
  signIn,
  signOut,
} from "@/lib/admin/client";
import { mockSession, mockWanted } from "@/lib/admin/mock";
import { shortAddr } from "@/lib/format";
import { Actions } from "./actions";
import { Log, Players, Rooms, Sets } from "./lists";
import { Overview } from "./overview";
import { BOX, Button, GRID, useLoad, when } from "./ui";

/** /admin: connect a wallet, sign in with it (Sign In With Solana), then the dashboard. */
export function AdminApp() {
  // Dev only: /admin?mock=1 opens the dashboard on made-up data, with no wallet or sign-in.
  const [mock, setMock] = useState(false);
  useEffect(() => setMock(mockWanted()), []);
  if (mock) return <MockDashboard />;
  return (
    <WalletGate steps={false} reason="Only admin wallets can open this page.">
      <Connected />
    </WalletGate>
  );
}

function MockDashboard() {
  const [session] = useState(mockSession);
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 border border-accent/25 bg-accent/[0.06] px-3 py-1.5 text-xs text-white/65">
        <FlaskConical size={13} aria-hidden className="text-accent" />
        Mock data for design work. Nothing here is real or onchain.
      </p>
      <Dashboard session={session} onExpired={() => {}} onLogout={() => {}} />
    </div>
  );
}

function Connected() {
  const w = useBeaglyWallet();
  // A new wallet starts signed out (the stored session belongs to one wallet).
  return w.address ? <Session key={w.address} wallet={w.address} /> : null;
}

function Session({ wallet }: { wallet: string }) {
  const [session, setSession] = useState<AdminSession | null>(() => loadSession(wallet));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const onExpired = useCallback(() => {
    forgetSession();
    setSession(null);
    setExpired(true);
  }, []);

  if (session) return <Dashboard session={session} onExpired={onExpired} onLogout={setSession} />;

  return (
    <section
      className={`mx-auto mt-6 flex w-full max-w-md flex-col items-center p-5 text-center ${BOX}`}
    >
      <picture>
        <source type="image/avif" srcSet="/modes/idle.avif" />
        <img src="/modes/idle.webp" alt="" width={928} height={1152} className="h-36 w-auto" />
      </picture>
      <span className="mt-3 bg-accent/12 px-2 py-0.5 text-[0.6875rem] font-semibold tracking-[0.14em] text-accent uppercase ring-1 ring-accent/30">
        Admin
      </span>
      <h1 className="mt-3 text-2xl font-bold tracking-tight">Sign in to the admin</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-white/60">
        Your wallet signs a message. It moves no funds and costs no fee. You stay signed in for 12
        hours in this tab.
      </p>
      <span className="mt-4 inline-flex h-8 items-center gap-1.5 border border-white/10 bg-white/[0.05] px-3 text-xs">
        <span aria-hidden className="size-1.5 bg-run" />
        <span className="font-mono text-white/85">{shortAddr(wallet)}</span>
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            setSession(await signIn(wallet));
            setExpired(false);
          } catch (e) {
            setError(adminErrorText(e));
          } finally {
            setBusy(false);
          }
        }}
        className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 bg-accent text-sm font-semibold text-ink transition-transform active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none"
      >
        {busy && (
          <span
            aria-hidden
            className="size-3.5 border-2 border-ink/30 border-t-ink motion-safe:animate-spin"
          />
        )}
        {busy ? "Check your wallet…" : "Sign in"}
      </button>
      {expired && (
        <AlertDialog
          tone="warning"
          title="Signed out"
          message="Your admin sign-in ended. Sign in again."
          onClose={() => setExpired(false)}
        />
      )}
      {error && <AlertDialog message={error} onClose={() => setError(null)} />}
    </section>
  );
}

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "actions", label: "Actions" },
  { id: "rooms", label: "Rooms" },
  { id: "sets", label: "Card sets" },
  { id: "players", label: "Players" },
  { id: "log", label: "Log" },
] as const;
type Tab = (typeof TABS)[number]["id"];

function Dashboard({
  session,
  onExpired,
  onLogout,
}: {
  session: AdminSession;
  onExpired: () => void;
  onLogout: (s: null) => void;
}) {
  const [tab, setTab] = useState<Tab>("overview");
  // ?tab=rooms opens that tab (handy for links and screenshots).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (TABS.some((x) => x.id === t)) setTab(t as Tab);
  }, []);
  const [refreshKey, setRefreshKey] = useState(0);
  const ov = useLoad(() => adminReads.overview(session.token), onExpired, refreshKey);
  const o = ov.data;
  const isAuthority = o?.config.authority === session.wallet;
  const lists = { token: session.token, onExpired, refreshKey };

  return (
    <div className="flex flex-col gap-2">
      {/* One strip: the tabs on the left, the account and its buttons on the right. */}
      <div className={`flex flex-col lg:flex-row lg:items-stretch lg:justify-between ${BOX}`}>
        {/* Phone: 3 by 2, no sideways scroll. Wide: one row. */}
        <nav
          aria-label="Admin sections"
          className="grid grid-cols-3 gap-px bg-white/10 sm:grid-cols-6 lg:flex lg:gap-0 lg:bg-transparent"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => setTab(t.id)}
              className={`h-9 px-2 text-xs font-semibold transition-colors lg:shrink-0 lg:border-r lg:border-white/10 lg:px-3.5 ${
                tab === t.id
                  ? "bg-accent text-ink"
                  : "bg-surface-2 text-white/55 hover:bg-white/[0.04] hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 px-2 py-1.5 text-xs lg:border-t-0 lg:py-1">
          <span className="inline-flex items-center gap-1.5 font-mono text-white/85">
            <span aria-hidden className="size-1.5 bg-run" />
            {shortAddr(session.wallet)}
          </span>
          {o && (
            <span className="bg-accent/12 px-1.5 py-0.5 text-[0.625rem] font-semibold tracking-[0.12em] text-accent uppercase ring-1 ring-accent/30">
              {isAuthority ? "Config authority" : "Admin"}
            </span>
          )}
          <span className="text-white/40">until {when(session.expiresAt)}</span>
          <span className="flex-1" aria-hidden />
          <Button onClick={() => setRefreshKey((k) => k + 1)} disabled={ov.loading}>
            <span className="inline-flex items-center gap-1.5">
              <RefreshCw
                size={13}
                aria-hidden
                className={ov.loading ? "motion-safe:animate-spin" : ""}
              />
              {ov.loading ? "Loading…" : "Refresh all"}
            </span>
          </Button>
          <Button
            onClick={async () => {
              await signOut(session.token);
              onLogout(null);
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <LogOut size={13} aria-hidden />
              Log out
            </span>
          </Button>
        </div>
      </div>

      <AlertWhen
        message={ov.error && `Overview: ${ov.error}`}
        action={{ label: "Try again", run: () => setRefreshKey((k) => k + 1) }}
      />

      {(tab === "overview" || tab === "actions") && !o && !ov.error && (
        <div className={`${GRID} lg:grid-cols-3`}>
          <span className="sr-only">Reading the vault and settings from devnet…</span>
          {[2, 1, 2, 1].map((span, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders
              key={i}
              aria-hidden
              className={`h-52 bg-surface-2 motion-safe:animate-pulse ${span === 2 ? "lg:col-span-2" : ""}`}
            />
          ))}
        </div>
      )}
      {tab === "overview" && o && <Overview o={o} />}
      {tab === "actions" && o && (
        <Actions
          token={session.token}
          overview={o}
          isAuthority={isAuthority}
          onDone={() => setRefreshKey((k) => k + 1)}
          onExpired={onExpired}
          refreshKey={refreshKey}
        />
      )}
      {tab === "rooms" && <Rooms {...lists} />}
      {tab === "sets" && <Sets {...lists} />}
      {tab === "players" && <Players {...lists} />}
      {tab === "log" && <Log {...lists} />}
    </div>
  );
}
