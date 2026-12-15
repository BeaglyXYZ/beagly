"use client";

import { type ButtonHTMLAttributes, type ReactNode, useCallback, useEffect, useState } from "react";
import { adminErrorText } from "@/lib/admin/client";
import { ApiFailure } from "@/lib/api";
import { explorer } from "@/lib/env";
import { shortAddr, UNKNOWN } from "@/lib/format";
import { useLive } from "@/lib/use-live";

// ---- Admin look: square corners, no gutters, dense. ----
/** A section box: square, a 1px line, no shadow. Put cards in a `GRID`. */
export const BOX = "border border-white/10 bg-surface-2";
/** A grid of cards: square boxes with a small gap between them. */
export const GRID = "grid gap-2 [&>*]:border [&>*]:border-white/10";
/** A grid whose cells touch: the 1px gap shows the line colour (stats inside one card). */
export const TOUCH = "grid gap-px border border-white/10 bg-white/10";
/** A section's title strip: small caps title left, actions right. */
export const HEAD =
  "flex min-h-9 items-center justify-between gap-2 border-b border-white/10 bg-white/[0.03] px-3 text-[0.6875rem] font-semibold tracking-[0.12em] text-white/60 uppercase";
/** A label above a value inside a cell. */
export const LABEL = "text-[0.6875rem] text-white/45";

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
  // Live: re-read quietly every 10 s while the page is in view (no loading state; a failed
  // background read keeps what is on screen).
  const live = useLive(10_000);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-reads on the live tick only
  useEffect(() => {
    if (live === 0) return;
    let on = true;
    fn()
      .then((d) => on && setData(d))
      .catch((e) => {
        if (on && e instanceof ApiFailure && e.status === 401) onExpired();
      });
    return () => {
      on = false;
    };
  }, [live]);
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
    <section className={BOX}>
      <div className={HEAD}>
        <h2>{title}</h2>
        {aside}
      </div>
      <div className="p-3">{children}</div>
    </section>
  );
}

/** A label and its value. Unknown values are "—". */
export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0 bg-surface-2 px-3 py-2">
      <dt className="text-xs text-white/55">{label}</dt>
      <dd className={`mt-0.5 font-medium break-words tabular-nums ${tone ?? ""}`}>
        {value ?? UNKNOWN}
      </dd>
    </div>
  );
}

export function Stats({ children }: { children: ReactNode }) {
  return <dl className={`${TOUCH} grid-cols-2 sm:grid-cols-3 lg:grid-cols-4`}>{children}</dl>;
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
    <p role={tone === "error" ? "alert" : "status"} className={`border px-3 py-1.5 text-xs ${c}`}>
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
        : "border border-white/12 bg-white/[0.04] text-white/85 hover:bg-white/[0.08]";
  return (
    <button
      type="button"
      {...p}
      className={`h-8 px-3 text-xs font-semibold transition disabled:opacity-50 ${c} ${p.className ?? ""}`}
    >
      {children}
    </button>
  );
}

/** A scrollable table that stays usable on a phone. */
export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-max text-left text-sm">
        <thead className="text-xs text-white/55">
          <tr>
            {head.map((h) => (
              <th
                key={h}
                className="whitespace-nowrap border-b border-white/10 px-2 py-1.5 font-medium"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums [&_td]:whitespace-nowrap [&_td]:border-b [&_td]:border-white/10 [&_td]:px-2 [&_td]:py-1.5">
          {children}
        </tbody>
      </table>
    </div>
  );
}
