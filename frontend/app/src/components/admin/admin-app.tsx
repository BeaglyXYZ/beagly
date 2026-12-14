"use client";

import { useCallback, useState } from "react";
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
import { shortAddr } from "@/lib/format";
import { Actions } from "./actions";
import { Log, Players, Rooms, Sets } from "./lists";
import { Overview } from "./overview";
import { Button, Notice, useLoad, when } from "./ui";

/** /admin: connect a wallet, sign in with it (Sign In With Solana), then the dashboard. */
export function AdminApp() {
  return (
    <WalletGate reason="Connect the Config authority wallet or a wallet on the admin list. Everyone else is turned away by the backend.">
      <Connected />
    </WalletGate>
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
    <section className="mx-auto flex w-full max-w-md flex-col gap-4 py-6">
      <div>
        <h1 className="text-2xl font-semibold">Sign in to the admin</h1>
        <p className="mt-1 text-sm text-white/65">
          Your wallet signs a sign-in message. It does not move funds or cost a fee. The sign-in
          lasts 12 hours in this tab.
        </p>
      </div>
      {expired && <Notice>Your admin sign-in ended. Sign in again.</Notice>}
      <Button
        tone="primary"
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
        className="py-3"
      >
        {busy ? "Check your wallet…" : `Sign in as ${shortAddr(wallet)}`}
      </Button>
      {error && <Notice tone="error">{error}</Notice>}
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
  const [refreshKey, setRefreshKey] = useState(0);
  const ov = useLoad(() => adminReads.overview(session.token), onExpired, refreshKey);
  const o = ov.data;
  const isAuthority = o?.config.authority === session.wallet;
  const lists = { token: session.token, onExpired, refreshKey };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-white/65">
          Signed in as <span className="font-mono text-white">{shortAddr(session.wallet)}</span>{" "}
          {o && (
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/80">
              {isAuthority ? "Config authority" : "Admin"}
            </span>
          )}{" "}
          <span className="text-white/45">until {when(session.expiresAt)}</span>
        </p>
        <div className="flex gap-2">
          <Button onClick={() => setRefreshKey((k) => k + 1)} disabled={ov.loading}>
            {ov.loading ? "Loading…" : "Refresh all"}
          </Button>
          <Button
            onClick={async () => {
              await signOut(session.token);
              onLogout(null);
            }}
          >
            Log out
          </Button>
        </div>
      </div>

      <nav
        aria-label="Admin sections"
        className="-mx-4 flex gap-1 overflow-x-auto border-b border-line px-4"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-current={tab === t.id ? "page" : undefined}
            onClick={() => setTab(t.id)}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              tab === t.id
                ? "border-accent text-white"
                : "border-transparent text-white/55 hover:text-white"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {ov.error && <Notice tone="error">Overview: {ov.error}</Notice>}

      {(tab === "overview" || tab === "actions") && !o && !ov.error && (
        <p className="text-sm text-white/60">Reading the vault and settings from devnet…</p>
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
