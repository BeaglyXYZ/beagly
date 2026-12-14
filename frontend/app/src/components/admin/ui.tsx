"use client";

import { type ButtonHTMLAttributes, type ReactNode, useCallback, useEffect, useState } from "react";
import { adminErrorText } from "@/lib/admin/client";
import { ApiFailure } from "@/lib/api";
import { explorer } from "@/lib/env";
import { shortAddr, UNKNOWN } from "@/lib/format";

/** Loads `fn` on mount and on `reload()`. A 401 calls `onExpired` (the session ended). */
export function useLoad<T>(fn: () => Promise<T>, onExpired: () => void, key: unknown = null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads on `key` and `tick` only
  useEffect(() => {
    let live = true;
    setLoading(true);
    fn()
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      })
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiFailure && e.status === 401) onExpired();
        else setError(adminErrorText(e));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

export function Panel({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A label and its value. Unknown values are "—". */
export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-2 px-3 py-2">
      <dt className="text-xs text-white/55">{label}</dt>
      <dd className={`mt-0.5 font-medium break-words tabular-nums ${tone ?? ""}`}>
        {value ?? UNKNOWN}
      </dd>
    </div>
  );
}

export function Stats({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{children}</dl>;
}

/** A short address linking to Solana Explorer. */
export function Addr({
  a,
  kind = "address",
}: {
  a: string | null | undefined;
  kind?: "address" | "tx";
}) {
  if (!a) return <>{UNKNOWN}</>;
  return (
    <a
      href={explorer(kind, a)}
      target="_blank"
      rel="noreferrer"
      title={a}
      className="font-mono text-accent hover:underline"
    >
      {shortAddr(a)}
    </a>
  );
}

/** Unix seconds as local date and time. */
export const when = (s: number | null | undefined) =>
  s == null
    ? UNKNOWN
    : new Date(s * 1000).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });

/** Seconds as "15 s", "5 min", "2 h", "1 day". */
export function secs(v: string | number | null | undefined) {
  if (v == null) return UNKNOWN;
  const n = Number(v);
  if (!Number.isFinite(n)) return UNKNOWN;
  if (n < 120) return `${n} s`;
  if (n < 7200) return `${Math.round(n / 60)} min`;
  if (n < 172_800) return `${Math.round(n / 3600)} h`;
  return `${Math.round(n / 86_400)} days`;
}

/** Basis points as a percent: 300 → "3%". */
export const bps = (v: number | null | undefined) =>
  v == null ? UNKNOWN : `${(v / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "error" | "ok";
  children: ReactNode;
}) {
  const c =
    tone === "error"
      ? "border-rug/40 text-rug"
      : tone === "ok"
        ? "border-run/40 text-run"
        : "border-line text-white/70";
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-xl border px-3 py-2 text-sm ${c}`}
    >
      {children}
    </p>
  );
}

export function Button({
  children,
  tone = "plain",
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "plain" | "primary" | "danger" }) {
  const c =
    tone === "primary"
      ? "bg-accent text-ink hover:brightness-110"
      : tone === "danger"
        ? "bg-rug text-ink hover:brightness-110"
        : "border border-line text-white/80 hover:bg-white/5";
  return (
    <button
      type="button"
      {...p}
      className={`rounded-full px-4 py-2 text-sm font-medium transition disabled:opacity-50 ${c} ${p.className ?? ""}`}
    >
      {children}
    </button>
  );
}

/** A scrollable table that stays usable on a phone. */
export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-max text-left text-sm">
        <thead className="text-xs text-white/55">
          <tr>
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap border-b border-line px-2 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums [&_td]:whitespace-nowrap [&_td]:border-b [&_td]:border-line [&_td]:px-2 [&_td]:py-2">
          {children}
        </tbody>
      </table>
    </div>
  );
}
