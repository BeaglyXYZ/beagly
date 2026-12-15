"use client";

import { Check, Copy, GraduationCap, type LucideIcon, Swords, Zap } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { AdminOverview, KeyBalance } from "@/lib/admin/types";
import { PAUSE_BITS } from "@/lib/admin/types";
import { count, tusdc, UNKNOWN } from "@/lib/format";
import { Addr, bps, GRID, HEAD, LABEL, secs } from "./ui";

const num = (v: string | null | undefined) => (v == null ? UNKNOWN : count(Number(v)));
const n = (v: string | null | undefined) => (v == null ? null : Number(v));
/** "48210.50 tUSDC" → "48,210.50" (tUSDC is shown once, as a unit). */
const amount = (base: string | null | undefined) =>
  base == null
    ? UNKNOWN
    : (Number(base) / 1e6).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

const MODE_ICON: Record<number, LucideIcon> = { 1: GraduationCap, 2: Zap, 4: Swords };
/** Below this a backend key cannot pay for much longer. */
const LOW_SOL = 0.1;

/** A grid cell holding one section. */
const CELL = "flex min-w-0 flex-col bg-surface-2";
/** A note on the right of a HEAD strip, in normal case. */
const ASIDE = "text-[0.6875rem] font-normal tracking-normal normal-case text-white/45";

/** The admin overview: the vault, play status, Quick activity, backend keys, rules and roles. */
export function Overview({ o }: { o: AdminOverview }) {
  const v = o.vault;
  const c = o.config;
  const r = o.royaleSettings;
  const pnl = n(v.pnl);
  const balance = n(v.balance);
  const reserved = n(v.reservedLiability);
  const reservedShare =
    balance && reserved != null ? Math.min(1, Math.max(0, reserved / balance)) : null;
  const wins = n(v.playerWins);
  const losses = n(v.playerLosses);
  const settled = wins != null && losses != null ? wins + losses : null;
  const winShare = settled ? (wins as number) / settled : null;
  const entries = r?.allowedEntries.filter((e) => e !== "0") ?? [];

  return (
    <div className={`${GRID} lg:grid-cols-3`}>
      {/* The vault: what the house holds, what is promised, and how it is doing. */}
      <section className={`${CELL} lg:col-span-2`}>
        <div className={HEAD}>
          <h2>House vault</h2>
          <span
            className={`inline-flex h-5 items-center px-1.5 text-[0.6875rem] font-semibold tracking-normal normal-case tabular-nums ${
              pnl == null
                ? "bg-white/[0.06] text-white/60"
                : pnl < 0
                  ? "bg-rug/15 text-rug"
                  : "bg-run/15 text-run"
            }`}
            title="Balance minus funded plus withdrawn"
          >
            PnL {tusdc(v.pnl, true)}
          </span>
        </div>
        <div className="p-3">
          <p className="flex items-baseline gap-2">
            <span className="text-3xl leading-none font-bold tracking-tight tabular-nums">
              {amount(v.balance)}
            </span>
            <span className="text-xs font-semibold text-white/50">tUSDC</span>
          </p>
          {/* Free vs reserved for open predictions. */}
          <div className="mt-3 flex h-2 bg-white/[0.06]">
            <div
              className="h-full bg-accent"
              style={{ width: reservedShare == null ? 0 : `${(1 - reservedShare) * 100}%` }}
            />
            <div
              className="h-full bg-accent/35"
              style={{ width: reservedShare == null ? 0 : `${reservedShare * 100}%` }}
            />
          </div>
          <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[0.6875rem]">
            <span className="flex items-center gap-1.5 text-white/55">
              <span aria-hidden className="size-2 bg-accent" />
              Free
              <span className="text-sm font-semibold text-white/85 tabular-nums">
                {balance != null && reserved != null ? tusdc(String(balance - reserved)) : UNKNOWN}
              </span>
            </span>
            <span className="flex items-center gap-1.5 text-white/55">
              <span aria-hidden className="size-2 bg-accent/35" />
              Reserved for open predictions
              <span className="text-sm font-semibold text-white/85 tabular-nums">
                {tusdc(v.reservedLiability)}
              </span>
            </span>
          </div>
        </div>
        <dl className="mt-auto grid grid-cols-3 gap-px border-t border-white/10 bg-white/10">
          <Stat label="Total funded" value={tusdc(v.totalFunded)} />
          <Stat label="Total withdrawn" value={tusdc(v.totalWithdrawn)} />
          <Stat label="Battle Royale fees" value={tusdc(v.royaleFees)} />
        </dl>
        <p className="flex items-center justify-between gap-2 border-t border-white/10 px-3 py-1.5 text-xs">
          <span className={LABEL}>House token account</span>
          <Addr a={v.houseToken} />
        </p>
      </section>

      {/* Which modes are open. */}
      <section className={CELL}>
        <div className={HEAD}>
          <h2>Play status</h2>
        </div>
        <ul className="flex flex-1 flex-col divide-y divide-white/10">
          {PAUSE_BITS.map((p) => {
            const paused = (c.paused & p.bit) !== 0;
            const Icon = MODE_ICON[p.bit] ?? Zap;
            return (
              <li key={p.bit} className="flex flex-1 items-center gap-2.5 px-3 py-2">
                <span className="grid size-7 place-items-center bg-white/[0.06] text-accent">
                  <Icon size={15} aria-hidden />
                </span>
                <span className="flex-1 text-sm font-semibold">{p.label}</span>
                <span
                  className={`inline-flex h-5 items-center gap-1.5 px-1.5 text-[0.6875rem] font-semibold ${
                    paused ? "bg-rug/15 text-rug" : "bg-run/15 text-run"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`size-1.5 ${paused ? "bg-rug" : "bg-run motion-safe:animate-pulse"}`}
                  />
                  {paused ? "Paused" : "Open"}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Quick: how players are doing against the house. */}
      <section className={`${CELL} lg:col-span-2`}>
        <div className={HEAD}>
          <h2>Quick activity</h2>
          <span className={ASIDE}>
            <span className="font-semibold text-white/80 tabular-nums">{num(v.predictions)}</span>{" "}
            predictions
          </span>
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2 p-3">
          <div className="flex justify-between gap-2">
            <div>
              <p className="text-[0.6875rem] font-semibold text-run">Player right</p>
              <p className="flex items-baseline gap-1.5 tabular-nums">
                <span className="text-2xl leading-tight font-bold text-run">
                  {num(v.playerWins)}
                </span>
                {winShare != null && (
                  <span className="text-xs text-white/45">{Math.round(winShare * 100)}%</span>
                )}
              </p>
            </div>
            <div className="text-right">
              <p className="text-[0.6875rem] font-semibold text-rug">Player wrong</p>
              <p className="flex items-baseline justify-end gap-1.5 tabular-nums">
                {winShare != null && (
                  <span className="text-xs text-white/45">{Math.round((1 - winShare) * 100)}%</span>
                )}
                <span className="text-2xl leading-tight font-bold text-rug">
                  {num(v.playerLosses)}
                </span>
              </p>
            </div>
          </div>
          <div className="flex h-2.5 bg-white/[0.06]">
            <div
              className="h-full bg-run"
              style={{ width: winShare == null ? 0 : `${winShare * 100}%` }}
            />
            <div
              className="h-full bg-rug"
              style={{ width: winShare == null ? 0 : `${(1 - winShare) * 100}%` }}
            />
          </div>
        </div>
        <dl className="mt-auto grid grid-cols-3 gap-px border-t border-white/10 bg-white/10">
          <Stat label="Stakes kept" value={tusdc(v.quickWon)} />
          <Stat label="Paid out" value={tusdc(v.quickPaid)} />
          <Stat label="Paid by timeout" value={num(v.timeouts)} />
        </dl>
      </section>

      {/* The backend keys pay fees and rent in SOL. */}
      <section className={CELL}>
        <div className={HEAD}>
          <h2>Backend keys</h2>
          <span className={ASIDE}>SOL for fees and rent</span>
        </div>
        <ul className="flex flex-1 flex-col divide-y divide-white/10">
          {(["relayer", "faucet", "scheduler"] as const).map((k) => (
            <KeyRow key={k} name={`${k[0]?.toUpperCase()}${k.slice(1)}`} b={o.keys[k]} />
          ))}
        </ul>
      </section>

      {/* The rules each mode runs on. */}
      <section className={CELL}>
        <div className={HEAD}>
          <h2 className="flex items-center gap-1.5">
            <Zap size={13} aria-hidden className="text-accent" />
            Quick rules
          </h2>
        </div>
        <Rows>
          <Row label="House edge" value={bps(c.params?.houseEdgeBps)} />
          <Row
            label="Max payout per prediction (of free vault)"
            value={bps(c.params?.maxLiabilityBps)}
          />
          <Row label="Daily limit per player" value={tusdc(c.params?.quickDailyLimit)} />
          <Row
            label="Timeout before a player can claim"
            value={secs(c.params?.quickRevealTimeoutSecs)}
          />
          <Row label="Deal open for" value={secs(c.params?.quickDealTtlSecs)} />
        </Rows>
      </section>

      <section className={CELL}>
        <div className={HEAD}>
          <h2 className="flex items-center gap-1.5">
            <Swords size={13} aria-hidden className="text-accent" />
            Battle Royale settings
          </h2>
        </div>
        {r ? (
          <Rows>
            <Row
              label="Time to pick / reveal"
              value={`${secs(r.pickTimeSecs)} / ${secs(r.revealTimeSecs)}`}
            />
            <Row label="Rounds at most" value={r.roundsMax} />
            <Row label="Players at most" value={r.maxPlayers} />
            <Row label="Fee on the pot" value={bps(r.feeBps)} />
            <Row
              label="Entries allowed"
              value={
                <span className="flex flex-wrap justify-end gap-1">
                  {entries.length === 0
                    ? UNKNOWN
                    : entries.map((e) => (
                        <span
                          key={e}
                          className="bg-accent/12 px-1.5 py-px text-[0.6875rem] font-semibold text-accent ring-1 ring-accent/25 ring-inset"
                        >
                          {tusdc(e)}
                        </span>
                      ))}
                </span>
              }
            />
            <Row
              label="Start window"
              value={`${secs(r.minLeadSecs)} to ${secs(r.maxLeadSecs)} ahead`}
            />
            <Row label="Cancel when stuck for" value={secs(r.stuckTimeoutSecs)} />
          </Rows>
        ) : (
          <p className="flex-1 px-3 py-2 text-sm text-white/60">Not set onchain yet.</p>
        )}
      </section>

      {/* Who holds which power. */}
      <section className={CELL}>
        <div className={HEAD}>
          <h2>Who can change things</h2>
        </div>
        <ul className="flex flex-1 flex-col divide-y divide-white/10">
          <Role title="Config authority" a={c.authority} accent />
          <Role title="Relayer" a={c.relayer} />
          {c.admins.length === 0 ? (
            <li className="flex flex-1 items-center px-3 py-2 text-sm text-white/55">No admins</li>
          ) : (
            c.admins.map((a, i) => <Role key={a} title={`Admin ${i + 1}`} a={a} />)
          )}
        </ul>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 bg-surface-2 px-3 py-2">
      <dt className={`${LABEL} leading-tight`}>{label}</dt>
      <dd className="m-0 mt-0.5 text-[0.8125rem] font-semibold break-words tabular-nums sm:text-sm">
        {value}
      </dd>
    </div>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <dl className="flex flex-1 flex-col divide-y divide-white/10">{children}</dl>;
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-between gap-3 px-3 py-1.5">
      <dt className="text-[0.6875rem] text-white/55">{label}</dt>
      <dd className="m-0 text-right text-sm font-semibold tabular-nums">{value ?? UNKNOWN}</dd>
    </div>
  );
}

function KeyRow({ name, b }: { name: string; b: KeyBalance | null }) {
  const low = b != null && b.sol < LOW_SOL;
  return (
    <li className="flex flex-1 flex-col justify-center px-3 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{name}</span>
        <span className={`text-sm font-semibold tabular-nums ${low ? "text-rug" : ""}`}>
          {b ? `${b.sol.toLocaleString("en-US", { maximumFractionDigits: 3 })} SOL` : UNKNOWN}
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2 text-xs">
        <Addr a={b?.address} />
        {low && (
          <span className="bg-rug/15 px-1.5 text-[0.6875rem] font-semibold text-rug">Low</span>
        )}
      </div>
    </li>
  );
}

function Role({ title, a, accent = false }: { title: string; a: string; accent?: boolean }) {
  return (
    <li className="flex flex-1 items-center justify-between gap-2 px-3 py-2">
      <div className="min-w-0">
        <p className={`text-[0.6875rem] ${accent ? "text-accent" : "text-white/45"}`}>{title}</p>
        <p className="text-sm">
          <Addr a={a} />
        </p>
      </div>
      <CopyButton value={a} label={`${title} address`} />
    </li>
  );
}

/** A square copy button: copies `value` and shows a check for 1.5 s. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      title={copied ? "Copied" : "Copy"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          // Clipboard blocked: nothing to show.
        }
      }}
      className={`grid size-7 shrink-0 place-items-center border border-white/10 transition-colors hover:bg-white/[0.06] ${
        copied ? "text-run" : "text-white/60"
      }`}
    >
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
    </button>
  );
}
