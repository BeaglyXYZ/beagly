"use client";

import {
  Check,
  Coins,
  Copy,
  GraduationCap,
  History,
  Layers,
  Lock,
  type LucideIcon,
  RotateCw,
  Swords,
  Users,
  Zap,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { AlertWhen } from "@/components/alert-dialog";
import { adminReads } from "@/lib/admin/client";
import type { AdminLogEntry, AdminRoom, AdminSet } from "@/lib/admin/types";
import { count, share, tusdc, UNKNOWN } from "@/lib/format";
import { Addr, BOX, Button, HEAD, LABEL, TOUCH, useLoad, when } from "./ui";

type ListProps = { token: string; onExpired: () => void; refreshKey?: number };

/* ------------------------------------------------------------------ shared pieces */

const Reload = ({ onClick, loading }: { onClick: () => void; loading: boolean }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={loading}
    className="inline-flex h-6 items-center gap-1.5 border border-white/12 bg-white/[0.04] px-2 text-[0.6875rem] font-semibold tracking-normal text-white/80 normal-case transition hover:bg-white/[0.08] disabled:opacity-50"
  >
    <RotateCw size={12} aria-hidden className={loading ? "motion-safe:animate-spin" : undefined} />
    {loading ? "Loading…" : "Reload"}
  </button>
);

/** A tab: one square box, a title strip (title, note, chips, Reload), then the content flush. */
function Shell({
  icon: Icon,
  title,
  note,
  chips,
  reload,
  children,
}: {
  icon: LucideIcon;
  title: string;
  note?: string;
  chips?: ReactNode;
  reload: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={BOX}>
      {/* Phone: title and Reload on one line, chips wrap on the line below.
          md+: the chips and Reload are one group, as on desktop. */}
      <div className={`${HEAD} flex-wrap py-1`}>
        <div className="flex min-w-0 flex-1 items-center gap-2 md:flex-initial">
          <Icon size={13} aria-hidden className="shrink-0 text-accent" />
          <h2 className="shrink-0">{title}</h2>
          {note && (
            <span className="hidden truncate font-normal tracking-normal text-white/40 normal-case lg:inline">
              {note}
            </span>
          )}
        </div>
        <div className="contents tracking-normal normal-case md:flex md:flex-wrap md:items-center md:gap-1">
          {chips ? (
            <div className="order-last flex w-full flex-wrap items-center gap-1 pb-1 md:contents">
              {chips}
            </div>
          ) : null}
          {reload}
        </div>
      </div>
      {children}
    </section>
  );
}

type Tone = "run" | "rug" | "accent" | "plain";

const TONE: Record<Tone, { pill: string; dot: string; text: string }> = {
  run: { pill: "bg-run/12 text-run", dot: "bg-run", text: "text-run" },
  rug: { pill: "bg-rug/12 text-rug", dot: "bg-rug", text: "text-rug" },
  accent: { pill: "bg-accent/12 text-accent", dot: "bg-accent", text: "text-accent" },
  plain: { pill: "bg-white/[0.06] text-white/60", dot: "bg-white/40", text: "text-white/60" },
};

const STATUS_TONE: Record<string, Tone> = {
  open: "run",
  running: "accent",
  prepared: "accent",
  confirmed: "run",
  failed: "rug",
  finished: "plain",
  cancelled: "plain",
};
/** Statuses still moving get a pulsing dot. */
const LIVE = new Set(["open", "running", "prepared"]);

const label = (s: string) => {
  const t = s.replace(/_/g, " ").trim();
  return t ? `${t[0]?.toUpperCase()}${t.slice(1)}` : UNKNOWN;
};

const CHIP =
  "inline-flex h-6 items-center gap-1 px-1.5 text-[0.6875rem] font-semibold tabular-nums";

function StatusPill({ status }: { status: string }) {
  const t = TONE[STATUS_TONE[status] ?? "plain"];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 text-[0.6875rem] font-semibold ${t.pill}`}
    >
      <span
        aria-hidden
        className={`size-1.5 ${t.dot} ${LIVE.has(status) ? "motion-safe:animate-pulse" : ""}`}
      />
      {label(status)}
    </span>
  );
}

/** Status count chips for the title strip: the total, then one per status. */
function StatusChips({
  total,
  noun,
  byStatus,
  order,
}: {
  total: number;
  noun: string;
  byStatus: Map<string, number>;
  order: string[];
}) {
  const statuses = [...byStatus.keys()].sort(
    (a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b),
  );
  return (
    <>
      <span className={`${CHIP} bg-white/[0.06] text-white/80`}>
        {count(total)} {noun}
      </span>
      {statuses.map((s) => {
        const t = TONE[STATUS_TONE[s] ?? "plain"];
        return (
          <span key={s} className={`${CHIP} ${t.pill}`}>
            <span aria-hidden className={`size-1.5 ${t.dot}`} />
            {label(s)} {count(byStatus.get(s))}
          </span>
        );
      })}
    </>
  );
}

const countBy = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return m;
};

/** A thin square bar for a share 0..1; empty when unknown. */
function Bar({
  value,
  tone = "bg-accent",
  className = "w-16",
}: {
  value: number | null;
  tone?: string;
  className?: string;
}) {
  const w = value == null ? 0 : Math.min(1, Math.max(0, value)) * 100;
  return (
    <div className={`h-1 shrink-0 bg-white/[0.08] ${className}`}>
      <div className={`h-full ${tone}`} style={{ width: `${w}%` }} />
    </div>
  );
}

/** A square copy button: copies `value`, shows a check for 1.5 s. */
function CopyBtn({ value, name }: { value: string; name: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
      aria-label={copied ? "Copied" : `Copy ${name}`}
      title={copied ? "Copied" : `Copy ${name}`}
      className={`grid size-5 shrink-0 place-items-center transition-colors ${
        copied ? "bg-run/15 text-run" : "text-white/45 hover:bg-white/[0.08] hover:text-white"
      }`}
    >
      {copied ? <Check size={11} strokeWidth={2.6} /> : <Copy size={11} />}
    </button>
  );
}

/** An address or signature with its Explorer link and a copy button. */
function AddrCopy({
  a,
  kind = "address",
  name,
}: {
  a: string | null | undefined;
  kind?: "address" | "tx";
  name: string;
}) {
  return (
    <span className="inline-flex items-center gap-0.5">
      <Addr a={a} kind={kind} />
      {a && <CopyBtn value={a} name={name} />}
    </span>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-3 py-2 text-xs text-white/55">{children}</p>;
}

/** Pulsing square rows while the first load runs. */
function Skeleton({ n }: { n: number }) {
  return (
    <div aria-hidden className="divide-y divide-white/10">
      {Array.from({ length: n }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders
        <div key={i} className="h-7 bg-white/[0.03] motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

/** A dense table: sticky header, line rows, tabular numbers. */
function DataTable({
  head,
  children,
}: {
  head: { label: string; right?: boolean }[];
  children: ReactNode;
}) {
  return (
    <div className="hidden max-h-[70vh] overflow-auto md:block">
      <table className="w-full min-w-max text-left text-xs">
        <thead className="sticky top-0 z-10 bg-surface-2 text-[0.6875rem] tracking-wide text-white/50 uppercase">
          <tr>
            {head.map((h) => (
              <th
                key={h.label}
                className={`border-b border-white/10 px-2 py-1.5 font-medium whitespace-nowrap ${h.right ? "text-right" : ""}`}
              >
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/10 tabular-nums [&_td]:px-2 [&_td]:py-1.5 [&_td]:whitespace-nowrap [&_tr]:transition-colors [&_tr:hover]:bg-white/[0.03]">
          {children}
        </tbody>
      </table>
    </div>
  );
}

/** Below md the table is hidden and each row is a stacked item: no sideways scrolling. */
function PhoneList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-white/10 md:hidden">{children}</ul>;
}

/** One phone item: a top line (identity left, status right), then touching label/value cells. */
function PhoneItem({
  top,
  right,
  children,
}: {
  top: ReactNode;
  right: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="px-3 py-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">{top}</div>
        <div className="flex shrink-0 items-center">{right}</div>
      </div>
      <dl className={`${TOUCH} mt-1.5 grid-cols-2`}>{children}</dl>
    </li>
  );
}

function Cell({
  label: name,
  wide,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`min-w-0 bg-surface-2 px-2 py-1 ${wide ? "col-span-2" : ""}`}>
      <dt className={LABEL}>{name}</dt>
      <dd className="min-w-0 text-xs break-words text-white/85 tabular-nums">{children}</dd>
    </div>
  );
}

/* ------------------------------------------------------------------ Rooms */

const ROOM_ORDER = ["open", "running", "finished", "cancelled"];

export function Rooms({ token, onExpired, refreshKey }: ListProps) {
  const q = useLoad(() => adminReads.rooms(token), onExpired, refreshKey);
  const rooms = q.data?.rooms ?? [];
  return (
    <Shell
      icon={Swords}
      title="Rooms"
      note="Open rooms and rooms closed in the last 24 hours."
      chips={
        rooms.length > 0 && (
          <StatusChips
            total={rooms.length}
            noun="rooms"
            byStatus={countBy(rooms, (r) => r.status)}
            order={ROOM_ORDER}
          />
        )
      }
      reload={<Reload onClick={q.reload} loading={q.loading} />}
    >
      {!q.data && q.loading && <Skeleton n={8} />}
      {q.data && rooms.length === 0 && (
        <Empty>No open rooms, and none closed in the last 24 hours.</Empty>
      )}
      {rooms.length > 0 && (
        <DataTable
          head={[
            { label: "Status" },
            { label: "Entry", right: true },
            { label: "Type" },
            { label: "Set", right: true },
            { label: "Players" },
            { label: "Rounds", right: true },
            { label: "Starts" },
            { label: "Room" },
            { label: "Created by" },
          ]}
        >
          {rooms.map((r) => (
            <RoomRow key={r.address} r={r} />
          ))}
        </DataTable>
      )}
      {rooms.length > 0 && (
        <PhoneList>
          {rooms.map((r) => (
            <RoomItem key={r.address} r={r} />
          ))}
        </PhoneList>
      )}
      <AlertWhen message={q.error} action={{ label: "Try again", run: q.reload }} />
    </Shell>
  );
}

function RoomRow({ r }: { r: AdminRoom }) {
  const done = r.status === "finished" || r.status === "cancelled";
  return (
    <tr>
      <td>
        <StatusPill status={r.status} />
      </td>
      <td className="text-right font-semibold">{tusdc(r.entry)}</td>
      <td>
        <span
          className={`inline-flex items-center gap-1 ${r.private ? "text-accent" : "text-white/70"}`}
        >
          {r.private ? <Lock size={12} aria-hidden /> : <Swords size={12} aria-hidden />}
          {r.private ? "Private" : "Public"}
        </span>
      </td>
      <td className="text-right">#{r.setId}</td>
      <td>
        <span className="flex items-center gap-2">
          <Bar
            value={r.maxPlayers ? r.players / r.maxPlayers : null}
            tone={done ? "bg-white/45" : "bg-accent"}
          />
          <span className="text-white/75">
            {r.players}/{r.maxPlayers}
          </span>
        </span>
      </td>
      <td className="text-right">{count(r.rounds)}</td>
      <td className="text-white/65">{when(r.startsAt)}</td>
      <td>
        <AddrCopy a={r.address} name="room address" />
      </td>
      <td>
        {r.createTx ? (
          <AddrCopy a={r.createTx} kind="tx" name="create transaction" />
        ) : (
          <AddrCopy a={r.creator} name="creator address" />
        )}
      </td>
    </tr>
  );
}

function RoomItem({ r }: { r: AdminRoom }) {
  const done = r.status === "finished" || r.status === "cancelled";
  return (
    <PhoneItem
      top={
        <>
          <span className="text-sm font-semibold tabular-nums">{tusdc(r.entry)}</span>
          <span
            className={`inline-flex items-center gap-1 text-xs ${r.private ? "text-accent" : "text-white/70"}`}
          >
            {r.private ? <Lock size={12} aria-hidden /> : <Swords size={12} aria-hidden />}
            {r.private ? "Private" : "Public"}
          </span>
        </>
      }
      right={<StatusPill status={r.status} />}
    >
      <Cell label="Set">#{r.setId}</Cell>
      <Cell label="Players">
        <span className="text-white/75">
          {r.players}/{r.maxPlayers}
        </span>
        <Bar
          value={r.maxPlayers ? r.players / r.maxPlayers : null}
          tone={done ? "bg-white/45" : "bg-accent"}
          className="mt-1 w-full"
        />
      </Cell>
      <Cell label="Rounds">{count(r.rounds)}</Cell>
      <Cell label="Starts">
        <span className="text-white/65">{when(r.startsAt)}</span>
      </Cell>
      <Cell label="Room">
        <AddrCopy a={r.address} name="room address" />
      </Cell>
      <Cell label="Created by">
        {r.createTx ? (
          <AddrCopy a={r.createTx} kind="tx" name="create transaction" />
        ) : (
          <AddrCopy a={r.creator} name="creator address" />
        )}
      </Cell>
    </PhoneItem>
  );
}

/* ------------------------------------------------------------------ Card sets */

const KIND_ICON: Record<string, LucideIcon> = {
  practice: GraduationCap,
  quick: Zap,
  royale: Swords,
};

export function Sets({ token, onExpired, refreshKey }: ListProps) {
  const q = useLoad(() => adminReads.sets(token), onExpired, refreshKey);
  const sets = q.data?.sets ?? [];
  return (
    <Shell
      icon={Layers}
      title="Card sets"
      note="Published sets, with how many cards are used and how many answers are public."
      chips={
        sets.length > 0 && (
          <span className={`${CHIP} bg-white/[0.06] text-white/80`}>{count(sets.length)} sets</span>
        )
      }
      reload={<Reload onClick={q.reload} loading={q.loading} />}
    >
      {!q.data && q.loading && <Skeleton n={4} />}
      {q.data && sets.length === 0 && <Empty>No published sets.</Empty>}
      {sets.length > 0 && (
        <DataTable
          head={[
            { label: "Set", right: true },
            { label: "Kind" },
            { label: "Rule" },
            { label: "RUG share" },
            { label: "Answers public" },
            { label: "Cards", right: true },
            { label: "Used", right: true },
            { label: "Left", right: true },
            { label: "Stake per card", right: true },
            { label: "Account" },
            { label: "Published" },
          ]}
        >
          {sets.map((s) => (
            <SetRow key={s.setId} s={s} />
          ))}
        </DataTable>
      )}
      {sets.length > 0 && (
        <PhoneList>
          {sets.map((s) => (
            <SetItem key={s.setId} s={s} />
          ))}
        </PhoneList>
      )}
      <AlertWhen message={q.error} action={{ label: "Try again", run: q.reload }} />
    </Shell>
  );
}

function SetRow({ s }: { s: AdminSet }) {
  const Icon = KIND_ICON[s.kind] ?? Layers;
  const low = s.kind === "quick" && s.left != null && s.left < s.leafCount * 0.2;
  const rug = s.leafCount ? s.nRug / s.leafCount : null;
  const revealed = s.leafCount ? s.revealedRecorded / s.leafCount : null;
  return (
    <tr>
      <td className="text-right font-semibold">#{s.setId}</td>
      <td>
        <span className="inline-flex items-center gap-1 text-accent">
          <Icon size={12} aria-hidden />
          {label(s.kind)}
        </span>
      </td>
      <td className="font-mono text-white/55">{s.ruleVersion}</td>
      <td>
        <span className="flex items-center gap-2">
          <span className="flex h-1 w-16 shrink-0 bg-white/[0.08]">
            <span className="h-full bg-rug" style={{ width: rug == null ? 0 : `${rug * 100}%` }} />
            <span
              className="h-full bg-run"
              style={{ width: rug == null ? 0 : `${(1 - rug) * 100}%` }}
            />
          </span>
          <span className="font-semibold">{rug == null ? UNKNOWN : share(rug)}</span>
          <span className="text-white/45">
            {count(s.nRug)} of {count(s.leafCount)}
          </span>
        </span>
      </td>
      <td>
        <span className="flex items-center gap-2">
          <Bar value={revealed} />
          <span className="font-semibold">{count(s.revealedRecorded)}</span>
          <span className="text-white/45">
            of {count(s.leafCount)}
            {revealed != null && ` (${share(revealed)})`}
          </span>
        </span>
      </td>
      <td className="text-right">{count(s.leafCount)}</td>
      <td className="text-right">{count(s.used)}</td>
      <td className={`text-right ${low ? "font-semibold text-rug" : ""}`}>
        {s.kind === "practice" ? (
          <span className="text-white/55">Reusable for practice</span>
        ) : (
          <>
            {count(s.left)}
            {low && <span className="ml-1 text-[0.6875rem]">low</span>}
          </>
        )}
      </td>
      <td className="text-right">{s.kind === "quick" ? tusdc(s.stake) : UNKNOWN}</td>
      <td>
        <AddrCopy a={s.address} name="set account" />
      </td>
      <td>
        <AddrCopy a={s.publishTx} kind="tx" name="publish transaction" />
      </td>
    </tr>
  );
}

function SetItem({ s }: { s: AdminSet }) {
  const Icon = KIND_ICON[s.kind] ?? Layers;
  const low = s.kind === "quick" && s.left != null && s.left < s.leafCount * 0.2;
  const rug = s.leafCount ? s.nRug / s.leafCount : null;
  const revealed = s.leafCount ? s.revealedRecorded / s.leafCount : null;
  return (
    <PhoneItem
      top={<span className="text-sm font-semibold tabular-nums">#{s.setId}</span>}
      right={
        <span className={`${CHIP} h-auto py-0.5 bg-accent/12 text-accent`}>
          <Icon size={12} aria-hidden />
          {label(s.kind)}
        </span>
      }
    >
      <Cell label="Rule">
        <span className="font-mono text-white/55">{s.ruleVersion}</span>
      </Cell>
      <Cell label="Cards">{count(s.leafCount)}</Cell>
      <Cell label="RUG share">
        <span className="font-semibold">{rug == null ? UNKNOWN : share(rug)}</span>{" "}
        <span className="text-white/45">
          {count(s.nRug)} of {count(s.leafCount)}
        </span>
        <span className="mt-1 flex h-1 w-full bg-white/[0.08]">
          <span className="h-full bg-rug" style={{ width: rug == null ? 0 : `${rug * 100}%` }} />
          <span
            className="h-full bg-run"
            style={{ width: rug == null ? 0 : `${(1 - rug) * 100}%` }}
          />
        </span>
      </Cell>
      <Cell label="Answers public">
        <span className="font-semibold">{count(s.revealedRecorded)}</span>{" "}
        <span className="text-white/45">
          of {count(s.leafCount)}
          {revealed != null && ` (${share(revealed)})`}
        </span>
        <Bar value={revealed} className="mt-1 w-full" />
      </Cell>
      <Cell label="Used">{count(s.used)}</Cell>
      <Cell label="Left">
        {s.kind === "practice" ? (
          <span className="text-white/55">Reusable for practice</span>
        ) : (
          <span className={low ? "font-semibold text-rug" : ""}>
            {count(s.left)}
            {low && <span className="ml-1 text-[0.6875rem]">low</span>}
          </span>
        )}
      </Cell>
      <Cell label="Stake per card">{s.kind === "quick" ? tusdc(s.stake) : UNKNOWN}</Cell>
      <Cell label="Account">
        <AddrCopy a={s.address} name="set account" />
      </Cell>
      <Cell label="Published" wide>
        <AddrCopy a={s.publishTx} kind="tx" name="publish transaction" />
      </Cell>
    </PhoneItem>
  );
}

/* ------------------------------------------------------------------ Players */

const PAGE = 50;

export function Players({ token, onExpired, refreshKey }: ListProps) {
  const [offset, setOffset] = useState(0);
  const q = useLoad(
    () => adminReads.players(token, PAGE, offset),
    onExpired,
    `${offset}:${refreshKey}`,
  );
  const total = q.data?.total ?? 0;
  const players = q.data?.players ?? [];
  return (
    <Shell
      icon={Users}
      title="Players"
      chips={
        q.data && <span className={`${CHIP} bg-accent/12 text-accent`}>{count(total)} players</span>
      }
      reload={<Reload onClick={q.reload} loading={q.loading} />}
    >
      {!q.data && q.loading && <Skeleton n={12} />}
      {q.data && players.length === 0 && <Empty>No players yet.</Empty>}
      {players.length > 0 && (
        <DataTable
          head={[
            { label: "Wallet" },
            { label: "Predictions", right: true },
            { label: "Right", right: true },
            { label: "Accuracy" },
            { label: "PnL", right: true },
            { label: "Rooms", right: true },
            { label: "First seen" },
            { label: "Last seen" },
          ]}
        >
          {players.map((p) => {
            const pnl = Number(p.pnl);
            const acc = p.predictions ? p.correct / p.predictions : null;
            return (
              <tr key={p.wallet}>
                <td>
                  <AddrCopy a={p.wallet} name="wallet" />
                </td>
                <td className="text-right">{count(p.predictions)}</td>
                <td className="text-right">{count(p.correct)}</td>
                <td>
                  <span className="flex items-center gap-2">
                    <Bar
                      value={acc}
                      tone={acc == null ? "bg-white/30" : acc >= 0.5 ? "bg-run" : "bg-rug"}
                    />
                    <span className="w-9 text-right font-semibold">
                      {acc == null ? UNKNOWN : share(acc)}
                    </span>
                  </span>
                </td>
                <td
                  className={`text-right font-semibold ${
                    pnl < 0 ? "text-rug" : pnl > 0 ? "text-run" : "text-white/70"
                  }`}
                >
                  {tusdc(p.pnl, true)}
                </td>
                <td className="text-right">{count(p.rooms)}</td>
                <td className="text-white/65">{when(p.firstSeenAt)}</td>
                <td className="text-white/65">{when(p.lastSeenAt)}</td>
              </tr>
            );
          })}
        </DataTable>
      )}
      {players.length > 0 && (
        <PhoneList>
          {players.map((p) => {
            const pnl = Number(p.pnl);
            const acc = p.predictions ? p.correct / p.predictions : null;
            return (
              <PhoneItem
                key={p.wallet}
                top={
                  <span className="text-sm">
                    <AddrCopy a={p.wallet} name="wallet" />
                  </span>
                }
                right={
                  <span
                    className={`text-sm font-semibold tabular-nums ${
                      pnl < 0 ? "text-rug" : pnl > 0 ? "text-run" : "text-white/70"
                    }`}
                  >
                    <span className="mr-1 text-[0.6875rem] font-normal text-white/45">PnL</span>
                    {tusdc(p.pnl, true)}
                  </span>
                }
              >
                <Cell label="Predictions">{count(p.predictions)}</Cell>
                <Cell label="Right">{count(p.correct)}</Cell>
                <Cell label="Accuracy">
                  <span className="font-semibold">{acc == null ? UNKNOWN : share(acc)}</span>
                  <Bar
                    value={acc}
                    tone={acc == null ? "bg-white/30" : acc >= 0.5 ? "bg-run" : "bg-rug"}
                    className="mt-1 w-full"
                  />
                </Cell>
                <Cell label="Rooms">{count(p.rooms)}</Cell>
                <Cell label="First seen">
                  <span className="text-white/65">{when(p.firstSeenAt)}</span>
                </Cell>
                <Cell label="Last seen">
                  <span className="text-white/65">{when(p.lastSeenAt)}</span>
                </Cell>
              </PhoneItem>
            );
          })}
        </PhoneList>
      )}
      {total > PAGE && (
        <div className="flex items-center justify-between gap-2 border-t border-white/10 px-2 py-1 text-xs text-white/60">
          <Button disabled={offset === 0 || q.loading} onClick={() => setOffset(offset - PAGE)}>
            Previous
          </Button>
          <span className="tabular-nums">
            {offset + 1} to {Math.min(offset + PAGE, total)} of {count(total)}
          </span>
          <Button
            disabled={offset + PAGE >= total || q.loading}
            onClick={() => setOffset(offset + PAGE)}
          >
            Next
          </Button>
        </div>
      )}
      <AlertWhen message={q.error} action={{ label: "Try again", run: q.reload }} />
    </Shell>
  );
}

/* ------------------------------------------------------------------ Log */

const HIDDEN_PARAMS = ["instructions", "messageSha256", "slot", "simulation", "room", "roomId"];

/** Params worth a glance; the full logged JSON (instruction bytes too) opens on tap. */
const shortParams = (p: Record<string, unknown> | null): string[] => {
  if (!p) return [];
  if ("prepared" in p)
    return [`for #${String(p.prepared)}${p.error ? ` (${String(p.error)})` : ""}`];
  return Object.entries(p)
    .filter(([k]) => !HIDDEN_PARAMS.includes(k))
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join("/") : String(v)}`);
};

const LOG_ORDER = ["prepared", "confirmed", "failed"];

export function Log({ token, onExpired, refreshKey }: ListProps) {
  const q = useLoad(() => adminReads.log(token, 200), onExpired, refreshKey);
  const entries = q.data?.entries ?? [];
  return (
    <Shell
      icon={History}
      title="Admin log"
      note="Each action is logged when prepared, then when confirmed or failed on Solana. The log cannot be edited."
      chips={
        entries.length > 0 && (
          <StatusChips
            total={entries.length}
            noun="entries"
            byStatus={countBy(entries, (e) => e.status)}
            order={LOG_ORDER}
          />
        )
      }
      reload={<Reload onClick={q.reload} loading={q.loading} />}
    >
      {!q.data && q.loading && <Skeleton n={12} />}
      {q.data && entries.length === 0 && <Empty>No admin actions yet.</Empty>}
      {entries.length > 0 && (
        <DataTable
          head={[
            { label: "#", right: true },
            { label: "Time" },
            { label: "Action" },
            { label: "Status" },
            { label: "Admin" },
            { label: "Transaction" },
            { label: "Params" },
          ]}
        >
          {entries.map((e) => (
            <LogRow key={e.id} e={e} />
          ))}
        </DataTable>
      )}
      {entries.length > 0 && (
        <PhoneList>
          {entries.map((e) => (
            <LogItem key={e.id} e={e} />
          ))}
        </PhoneList>
      )}
      <AlertWhen message={q.error} action={{ label: "Try again", run: q.reload }} />
    </Shell>
  );
}

const ACTION_ICON: Record<string, LucideIcon> = {
  schedule_room: Swords,
  set_royale_settings: Swords,
  set_pause: Zap,
  update_config: Layers,
  set_card_set_stake: Layers,
  fund_house: Coins,
};

function LogRow({ e }: { e: AdminLogEntry }) {
  const t = TONE[STATUS_TONE[e.status] ?? "plain"];
  const Icon = ACTION_ICON[e.action] ?? History;
  return (
    <tr className="align-top">
      <td className="text-right text-white/35">{e.id}</td>
      <td className="text-white/65">{when(e.at)}</td>
      <td>
        <span className="inline-flex items-center gap-1.5 font-semibold" title={e.action}>
          <Icon size={12} aria-hidden className={t.text} />
          {label(e.action)}
        </span>
      </td>
      <td>
        <StatusPill status={e.status} />
      </td>
      <td>
        <Addr a={e.admin} />
      </td>
      <td>{e.tx ? <AddrCopy a={e.tx} kind="tx" name="transaction" /> : UNKNOWN}</td>
      <td className="whitespace-normal!">
        <Params e={e} className="w-[26rem] max-w-[60vw]" />
      </td>
    </tr>
  );
}

/** The short params line; the full logged JSON opens on tap. On a phone the JSON wraps. */
function Params({
  e,
  className = "",
  wrap,
}: {
  e: AdminLogEntry;
  className?: string;
  wrap?: boolean;
}) {
  const params = shortParams(e.params);
  return (
    <details className={`group ${className}`}>
      <summary className="flex cursor-pointer list-none items-baseline gap-2 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 truncate font-mono text-[0.6875rem] text-white/70">
          {params.length ? params.join("  ") : UNKNOWN}
        </span>
        <span className="ml-auto shrink-0 text-accent hover:underline">
          <span className="group-open:hidden">Show params</span>
          <span className="hidden group-open:inline">Hide params</span>
        </span>
      </summary>
      <pre
        className={`mt-1 max-h-60 overflow-auto border border-white/10 bg-black/30 p-2 font-mono text-[0.6875rem] text-white/75 ${
          wrap ? "break-all whitespace-pre-wrap" : ""
        }`}
      >
        {JSON.stringify(e.params, null, 2)}
      </pre>
    </details>
  );
}

function LogItem({ e }: { e: AdminLogEntry }) {
  const t = TONE[STATUS_TONE[e.status] ?? "plain"];
  const Icon = ACTION_ICON[e.action] ?? History;
  return (
    <PhoneItem
      top={
        <span
          className="inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold"
          title={e.action}
        >
          <Icon size={13} aria-hidden className={`shrink-0 ${t.text}`} />
          <span className="truncate">{label(e.action)}</span>
        </span>
      }
      right={<StatusPill status={e.status} />}
    >
      <Cell label="#">
        <span className="text-white/55">{e.id}</span>
      </Cell>
      <Cell label="Time">
        <span className="text-white/65">{when(e.at)}</span>
      </Cell>
      <Cell label="Admin">
        <Addr a={e.admin} />
      </Cell>
      <Cell label="Transaction">
        {e.tx ? <AddrCopy a={e.tx} kind="tx" name="transaction" /> : UNKNOWN}
      </Cell>
      <Cell label="Params" wide>
        <Params e={e} wrap />
      </Cell>
    </PhoneItem>
  );
}
