"use client";

import { Check, GraduationCap, Lock, type LucideIcon, Swords, Zap } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { AlertDialog, AlertWhen } from "@/components/alert-dialog";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import {
  type ActionResult,
  type ActionStep,
  adminErrorText,
  adminReads,
  fromBase,
  runAction,
  toBase,
} from "@/lib/admin/client";
import { MOCK_TOKEN, mockAction } from "@/lib/admin/mock";
import type { AdminAction, AdminOverview, AdminSet } from "@/lib/admin/types";
import { AUTHORITY_ONLY, PAUSE_BITS } from "@/lib/admin/types";
import { explorer } from "@/lib/env";
import { tusdc, UNKNOWN } from "@/lib/format";
import { GRID, HEAD, LABEL, secs, useLoad, when } from "./ui";

interface Ctx {
  token: string;
  overview: AdminOverview;
  isAuthority: boolean;
  /** Called after an action reached the chain (refresh overview, lists, log). */
  onDone: () => void;
  onExpired: () => void;
}

type Built = { params: Record<string, unknown> } | { error: string };

const STEP: Record<ActionStep, string> = {
  preparing: "Preparing the transaction…",
  signing: "Approve it in your wallet…",
  confirming: "Waiting for Solana to confirm…",
};
const STEPS: { step: ActionStep; label: string }[] = [
  { step: "preparing", label: "Prepare" },
  { step: "signing", label: "Sign" },
  { step: "confirming", label: "Confirm" },
];

const MODE_ICON: Record<number, LucideIcon> = { 1: GraduationCap, 2: Zap, 4: Swords };

/** Whole number in [min, max], else NaN. */
const int = (s: string, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const t = s.trim();
  if (!/^\d+$/.test(t)) return Number.NaN;
  const n = Number(t);
  return n >= min && n <= max ? n : Number.NaN;
};

const PRIMARY =
  "inline-flex h-8 shrink-0 items-center justify-center gap-2 bg-accent px-3 text-xs font-semibold text-ink transition hover:brightness-110 disabled:opacity-45 motion-reduce:transition-none";
const OUTLINE =
  "inline-flex h-8 shrink-0 items-center justify-center border border-white/12 bg-white/[0.04] px-3 text-xs font-semibold text-white/85 transition-colors hover:bg-white/[0.08] disabled:opacity-45";
/** A square field: the input sits inside, units as a suffix. */
const FIELD_BOX =
  "flex h-8 items-center gap-2 border border-white/10 bg-white/[0.03] px-2 transition-colors focus-within:border-accent/70";
const SELECT =
  "h-8 w-full appearance-none border border-white/10 bg-white/[0.03] px-2 text-sm outline-none focus:border-accent/70 [&>option]:bg-surface";
/** One cell of a form's touching field grid. */
const CELL = "flex min-w-0 flex-col gap-1 bg-surface-2 px-2 py-1.5";

function Field({
  label,
  hint,
  className = "",
  children,
}: {
  label: string;
  hint?: ReactNode;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={`${CELL} ${className}`}>
      <label htmlFor={id} className={`${LABEL} truncate`} title={label}>
        {label}
      </label>
      {children(id)}
      {hint && <span className="truncate text-[0.6875rem] text-white/40">{hint}</span>}
    </div>
  );
}

function Input({
  label,
  hint,
  value,
  onChange,
  suffix,
  placeholder = UNKNOWN,
  className,
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(id) => (
        <div className={FIELD_BOX}>
          <input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="min-w-0 flex-1 bg-transparent text-sm font-semibold tabular-nums outline-none placeholder:text-white/25"
          />
          {suffix && (
            <span className="shrink-0 text-[0.6875rem] font-semibold text-white/45">{suffix}</span>
          )}
        </div>
      )}
    </Field>
  );
}

/** A read-only value in a field cell, the height of an input. */
function Readout({
  label,
  value,
  className = "",
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={`${CELL} ${className}`}>
      <span className={`${LABEL} lg:truncate`}>{label}</span>
      <span className="flex h-8 items-center truncate text-sm font-semibold tabular-nums">
        {value}
      </span>
    </div>
  );
}

function Spinner({ dark = false }: { dark?: boolean }) {
  return (
    <span
      aria-hidden
      className={`size-3 shrink-0 border-2 motion-safe:animate-spin ${
        dark ? "border-ink/30 border-t-ink" : "border-accent/30 border-t-accent"
      }`}
    />
  );
}

/** Prepare, sign, confirm: done steps get a check, the current one spins. */
function Steps({ step }: { step: ActionStep }) {
  const at = STEPS.findIndex((s) => s.step === step);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/10 px-3 py-2">
      <ol className="flex flex-1 items-center gap-2">
        {STEPS.map((s, i) => {
          const past = i < at;
          const now = i === at;
          return (
            <li key={s.step} className="flex flex-1 items-center gap-1.5">
              <span
                className={`grid size-5 shrink-0 place-items-center text-[0.6875rem] font-semibold ${
                  past
                    ? "bg-run/15 text-run"
                    : now
                      ? "bg-accent/12 ring-1 ring-accent/40"
                      : "bg-white/[0.06] text-white/40"
                }`}
              >
                {past ? <Check size={12} aria-hidden /> : now ? <Spinner /> : i + 1}
              </span>
              <span
                className={`text-xs font-semibold ${now ? "text-white" : past ? "text-white/70" : "text-white/40"}`}
              >
                {s.label}
              </span>
              {i < STEPS.length - 1 && (
                <span aria-hidden className={`h-px flex-1 ${past ? "bg-run/40" : "bg-white/10"}`} />
              )}
            </li>
          );
        })}
      </ol>
      <p role="status" className="text-[0.6875rem] text-white/55">
        {STEP[step]}
      </p>
    </div>
  );
}

/**
 * One admin action: fields, then prepare → wallet signs and sends → confirm. `confirm` actions
 * need a second click that names what will change.
 */
function ActionForm({
  ctx,
  action,
  title,
  about,
  confirm,
  build,
  wide = false,
  cols = "sm:grid-cols-2",
  children,
}: {
  ctx: Ctx;
  action: AdminAction;
  title: string;
  /** One short muted line next to the button. */
  about: string;
  confirm?: (p: Record<string, unknown>) => string;
  build: () => Built;
  /** Spans both columns on a wide screen. */
  wide?: boolean;
  /** Grid columns for the fields. */
  cols?: string;
  children: ReactNode;
}) {
  const w = useBeaglyWallet();
  const [armed, setArmed] = useState<string | null>(null);
  const [step, setStep] = useState<ActionStep | null>(null);
  const [alert, setAlert] = useState<{ text: string; tone: "error" | "warning" } | null>(null);
  /** The last transaction this form sent, kept reachable even when it failed. */
  const [tx, setTx] = useState<{ ok: boolean; text: string; signature: string } | null>(null);
  const authorityOnly = AUTHORITY_ONLY.has(action);
  const blocked = authorityOnly && !ctx.isAuthority;

  async function submit() {
    setAlert(null);
    setTx(null);
    const b = build();
    if ("error" in b) {
      setArmed(null);
      setAlert({ text: b.error, tone: "warning" });
      return;
    }
    if (confirm && !armed) {
      setArmed(confirm(b.params));
      return;
    }
    setArmed(null);
    const mock = ctx.token === MOCK_TOKEN;
    if (!mock && !w.signer) {
      setAlert({ text: "This wallet cannot sign transactions.", tone: "error" });
      return;
    }
    try {
      const r: ActionResult =
        mock || !w.signer
          ? await mockAction(setStep)
          : await runAction(ctx.token, w.signer, action, b.params, setStep);
      if (r.status === "confirmed") {
        setTx({
          ok: true,
          text: `Confirmed on Solana. Logged as #${r.id}.`,
          signature: r.signature,
        });
      } else {
        setTx({ ok: false, text: `Logged as #${r.id}.`, signature: r.signature });
        setAlert({
          text: `The transaction landed but failed on Solana. Logged as #${r.id}.`,
          tone: "error",
        });
      }
      ctx.onDone();
    } catch (e) {
      const signature = (e as { signature?: string }).signature;
      if ((e as { status?: number }).status === 401) ctx.onExpired();
      setAlert({ text: adminErrorText(e), tone: "error" });
      if (signature) {
        setTx({ ok: false, text: "The transaction was sent.", signature });
        ctx.onDone();
      }
    } finally {
      setStep(null);
    }
  }

  const busy = step !== null;
  return (
    <section
      className={`flex min-w-0 flex-col bg-surface-2 ${wide ? "lg:col-span-2" : ""}`}
      aria-busy={busy}
    >
      <div className={HEAD}>
        <h2 className="lg:truncate" title={about}>
          {title}
        </h2>
        {authorityOnly && (
          <span className="inline-flex shrink-0 items-center gap-1 border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[0.625rem] text-accent">
            <Lock size={10} aria-hidden />
            Authority only
          </span>
        )}
      </div>

      <fieldset
        disabled={busy || blocked}
        onChange={() => setArmed(null)}
        className={`grid min-w-0 flex-1 grid-cols-1 gap-px border-b border-white/10 bg-white/10 disabled:opacity-55 ${cols}`}
      >
        {children}
      </fieldset>

      {blocked && (
        <p className="flex items-center gap-2 border-b border-white/10 px-3 py-1.5 text-[0.6875rem] text-white/60">
          <Lock size={12} aria-hidden className="shrink-0 text-white/45" />
          Only the Config authority wallet can do this. You are signed in as an admin.
        </p>
      )}

      {busy && <Steps step={step} />}

      {armed && !busy ? (
        <div className="mt-auto flex flex-wrap items-center gap-2 border border-accent/60 bg-accent/[0.06] px-3 py-2">
          <div className="min-w-0 flex-1 basis-60">
            <p className="text-[0.625rem] font-semibold tracking-[0.12em] text-accent uppercase">
              Check before you sign
            </p>
            <p className="text-sm text-white/85">{armed}</p>
            <p className="text-[0.6875rem] text-white/45">Change a field to start over.</p>
          </div>
          <div className="flex gap-px">
            <button type="button" className={OUTLINE} onClick={() => setArmed(null)}>
              Cancel
            </button>
            <button type="button" className={PRIMARY} onClick={() => void submit()}>
              Confirm and sign
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-auto flex items-center gap-3 px-3 py-2">
          <p className="min-w-0 flex-1 lg:truncate text-[0.6875rem] text-white/45" title={about}>
            {about}
          </p>
          <button
            type="button"
            className={PRIMARY}
            disabled={busy || blocked}
            onClick={() => void submit()}
          >
            {busy && <Spinner dark />}
            {busy ? "Working…" : confirm ? "Review" : "Sign and send"}
          </button>
        </div>
      )}

      {tx && (
        <p
          role="status"
          className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-white/10 px-3 py-1.5 text-xs ${tx.ok ? "text-run" : "text-white/60"}`}
        >
          {tx.ok && <Check size={13} aria-hidden className="shrink-0" />}
          {tx.text}
          <a
            href={explorer("tx", tx.signature)}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-accent underline"
          >
            View on Explorer
          </a>
        </p>
      )}

      {alert && (
        <AlertDialog
          tone={alert.tone}
          title={alert.tone === "warning" ? "Check the form" : undefined}
          message={alert.text}
          onClose={() => setAlert(null)}
        />
      )}
    </section>
  );
}

// ---------- Pause ----------

function PauseForm({ ctx }: { ctx: Ctx }) {
  const [mask, setMask] = useState(ctx.overview.config.paused);
  const group = useId();
  const names = (m: number) =>
    PAUSE_BITS.filter((p) => m & p.bit)
      .map((p) => p.label)
      .join(", ") || "nothing";
  return (
    <ActionForm
      ctx={ctx}
      action="set_pause"
      title="Pause or open play"
      about="Pausing stops new play. Settles, claims and withdrawals keep working."
      cols=""
      build={() =>
        mask === ctx.overview.config.paused
          ? { error: "Nothing changed. Switch a mode first." }
          : { params: { paused: mask } }
      }
      confirm={() =>
        `Paused after this: ${names(mask)}. Now: ${names(ctx.overview.config.paused)}.`
      }
    >
      {PAUSE_BITS.map((p) => {
        const paused = (mask & p.bit) !== 0;
        const changed = paused !== ((ctx.overview.config.paused & p.bit) !== 0);
        const Icon = MODE_ICON[p.bit] ?? Zap;
        return (
          <div key={p.bit} className="flex items-center gap-2 bg-surface-2 px-3 py-1">
            <Icon size={14} aria-hidden className="shrink-0 text-accent" />
            <span className="flex-1 truncate text-sm font-semibold">
              {p.label}
              {changed && (
                <span className="ml-2 text-[0.6875rem] font-normal text-accent">Changed</span>
              )}
            </span>
            {/* Two radios (Open | Paused) so the fieldset sees the change and disarms. */}
            <div
              role="radiogroup"
              aria-label={`${p.label} play`}
              className="flex h-7 border border-white/10 text-[0.6875rem] font-semibold"
            >
              {([false, true] as const).map((v) => (
                <label key={String(v)} className="cursor-pointer">
                  <input
                    type="radio"
                    name={`${group}-${p.bit}`}
                    checked={paused === v}
                    onChange={() => setMask(v ? mask | p.bit : mask & ~p.bit)}
                    className="peer sr-only"
                  />
                  <span
                    className={`flex h-full w-16 items-center justify-center text-white/45 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-accent motion-reduce:transition-none ${
                      v
                        ? "peer-checked:bg-rug/15 peer-checked:text-rug"
                        : "peer-checked:bg-run/15 peer-checked:text-run"
                    }`}
                  >
                    {v ? "Paused" : "Open"}
                  </span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </ActionForm>
  );
}

// ---------- Battle Royale settings ----------

function RoyaleForm({ ctx }: { ctx: Ctx }) {
  const r = ctx.overview.royaleSettings;
  const [f, setF] = useState({
    pickTimeSecs: r?.pickTimeSecs ?? "",
    revealTimeSecs: r?.revealTimeSecs ?? "",
    roundsMax: r ? String(r.roundsMax) : "",
    maxPlayers: r ? String(r.maxPlayers) : "",
    feeBps: r ? String(r.feeBps) : "",
    minLeadSecs: r?.minLeadSecs ?? "",
    maxLeadSecs: r?.maxLeadSecs ?? "",
    stuckTimeoutSecs: r?.stuckTimeoutSecs ?? "",
  });
  const [entries, setEntries] = useState<string[]>(
    [0, 1, 2, 3].map((i) => {
      const e = r?.allowedEntries[i];
      return e && e !== "0" ? fromBase(e) : "";
    }),
  );
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  const build = (): Built => {
    const n = {
      pickTimeSecs: int(f.pickTimeSecs, 1),
      revealTimeSecs: int(f.revealTimeSecs, 1),
      roundsMax: int(f.roundsMax, 1, 32),
      maxPlayers: int(f.maxPlayers, 2, 16),
      feeBps: int(f.feeBps, 0, 10_000),
      minLeadSecs: int(f.minLeadSecs),
      maxLeadSecs: int(f.maxLeadSecs),
      stuckTimeoutSecs: int(f.stuckTimeoutSecs, 1),
    };
    const bad = Object.entries(n).find(([, v]) => Number.isNaN(v));
    if (bad) return { error: `Check “${bad[0]}”: it must be a whole number in range.` };
    if (n.maxLeadSecs < n.minLeadSecs)
      return { error: "The latest start must be later than the earliest start." };
    const allowedEntries = entries.map((e) => (e.trim() === "" ? "0" : toBase(e)));
    if (allowedEntries.some((e) => e === null))
      return { error: "Entries are tUSDC amounts with at most 6 decimals, or empty." };
    if (allowedEntries.every((e) => e === "0")) return { error: "Allow at least one entry." };
    return { params: { ...n, allowedEntries } };
  };

  return (
    <ActionForm
      ctx={ctx}
      action="set_royale_settings"
      title="Battle Royale settings"
      about="Applies to new rooms. Rooms already scheduled keep their rules."
      wide
      cols="grid-cols-2 lg:grid-cols-4"
      build={build}
      confirm={(p) =>
        `New rooms: ${secs(p.pickTimeSecs as number)} to pick, ${p.roundsMax} rounds, up to ${p.maxPlayers} players, fee ${(p.feeBps as number) / 100}%.`
      }
    >
      <Input
        label="Time to pick"
        suffix="seconds"
        value={f.pickTimeSecs}
        onChange={set("pickTimeSecs")}
      />
      <Input
        label="Time to reveal"
        suffix="seconds"
        hint="After the pick deadline"
        value={f.revealTimeSecs}
        onChange={set("revealTimeSecs")}
      />
      <Input
        label="Rounds at most"
        hint="1 to 32"
        value={f.roundsMax}
        onChange={set("roundsMax")}
      />
      <Input
        label="Players at most"
        hint="2 to 16"
        value={f.maxPlayers}
        onChange={set("maxPlayers")}
      />
      <Input
        label="Fee on the pot"
        suffix="bps"
        hint={`100 bps = 1%, now ${f.feeBps === "" ? UNKNOWN : `${Number(f.feeBps) / 100}%`}`}
        value={f.feeBps}
        onChange={set("feeBps")}
      />
      <Input
        label="Cancel a stuck room after"
        suffix="seconds"
        value={f.stuckTimeoutSecs}
        onChange={set("stuckTimeoutSecs")}
      />
      <Input
        label="Earliest start after scheduling"
        suffix="seconds"
        value={f.minLeadSecs}
        onChange={set("minLeadSecs")}
      />
      <Input
        label="Latest start after scheduling"
        suffix="seconds"
        value={f.maxLeadSecs}
        onChange={set("maxLeadSecs")}
      />
      <p className="col-span-full bg-white/[0.03] px-2 py-1 text-[0.6875rem] text-white/55">
        <span className="font-semibold tracking-[0.12em] uppercase">Entries allowed</span>
        <span className="ml-2 text-white/40">Up to 4. Leave a slot empty to leave it out.</span>
      </p>
      {entries.map((e, i) => (
        <Input
          // biome-ignore lint/suspicious/noArrayIndexKey: four fixed slots
          key={i}
          label={`Entry ${i + 1}`}
          suffix="tUSDC"
          value={e}
          onChange={(v) => setEntries(entries.map((x, j) => (j === i ? v : x)))}
        />
      ))}
    </ActionForm>
  );
}

// ---------- Schedule a room ----------

const pad = (n: number) => String(n).padStart(2, "0");
/** Unix seconds → the value of a datetime-local input (local time). */
const toLocalInput = (s: number) => {
  const d = new Date(s * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function ScheduleForm({ ctx, sets }: { ctx: Ctx; sets: AdminSet[] }) {
  const r = ctx.overview.royaleSettings;
  const entries = (r?.allowedEntries ?? []).filter((e) => e !== "0");
  const minLead = Number(r?.minLeadSecs ?? 0);
  const maxLead = Number(r?.maxLeadSecs ?? 0);
  const royaleSets = sets.filter((s) => s.kind === "royale");
  const group = useId();
  const [entry, setEntry] = useState(entries[0] ?? "");
  const [setId, setSetId] = useState("");
  const [start, setStart] = useState(() => {
    const t = Math.floor(Date.now() / 1000) + Math.max(minLead, 300) + 120;
    return toLocalInput(t - (t % 60) + 60);
  });

  const build = (): Built => {
    if (!r) return { error: "Battle Royale settings are not set onchain yet." };
    if (!entry) return { error: "Pick an entry." };
    const startTs = Math.floor(new Date(start).getTime() / 1000);
    if (!Number.isFinite(startTs)) return { error: "Pick a start time." };
    const now = Math.floor(Date.now() / 1000);
    if (startTs < now + minLead || startTs > now + maxLead)
      return {
        error: `The start must be between ${secs(minLead)} and ${secs(maxLead)} from now.`,
      };
    return {
      params: { entry, startTs, ...(setId === "" ? {} : { setId: Number(setId) }) },
    };
  };

  return (
    <ActionForm
      ctx={ctx}
      action="schedule_room"
      title="Schedule a public room"
      about={`Current settings. Your wallet pays the room rent and gets it back when the room closes.${r ? ` Start ${secs(minLead)} to ${secs(maxLead)} from now.` : ""}`}
      build={build}
    >
      {/* Entry as chips: a radio group, so the fieldset sees the change. */}
      <div className={`${CELL} sm:col-span-2`}>
        <span className={LABEL}>Entry</span>
        {entries.length === 0 ? (
          <p className="flex h-8 items-center text-sm text-white/55">No entries allowed yet</p>
        ) : (
          <div role="radiogroup" aria-label="Entry" className="flex flex-wrap gap-px">
            {entries.map((e) => (
              <label key={e} className="cursor-pointer">
                <input
                  type="radio"
                  name={group}
                  value={e}
                  checked={entry === e}
                  onChange={() => setEntry(e)}
                  className="peer sr-only"
                />
                <span className="inline-flex h-8 items-center border border-white/10 bg-white/[0.03] px-3 text-sm font-semibold text-white/70 tabular-nums transition-colors peer-checked:border-accent/60 peer-checked:bg-accent/12 peer-checked:text-accent peer-focus-visible:outline-2 peer-focus-visible:outline-accent motion-reduce:transition-none">
                  {tusdc(e)}
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
      <Field
        label="Starts at (your local time)"
        hint={start ? when(new Date(start).getTime() / 1000) : undefined}
      >
        {(id) => (
          <input
            id={id}
            type="datetime-local"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            className={`${SELECT} tabular-nums [color-scheme:dark]`}
          />
        )}
      </Field>
      <Field label="Card set">
        {(id) => (
          <select
            id={id}
            value={setId}
            onChange={(e) => setSetId(e.target.value)}
            className={SELECT}
          >
            <option value="">Newest Battle Royale set</option>
            {royaleSets.map((s) => (
              <option key={s.setId} value={s.setId}>
                Set {s.setId} ({s.leafCount} cards)
              </option>
            ))}
          </select>
        )}
      </Field>
    </ActionForm>
  );
}

// ---------- Quick rules (update_config) ----------

function QuickConfigForm({ ctx }: { ctx: Ctx }) {
  const p = ctx.overview.config.params;
  const [f, setF] = useState({
    houseEdgeBps: String(p.houseEdgeBps),
    maxLiabilityBps: String(p.maxLiabilityBps),
    quickDailyLimit: fromBase(p.quickDailyLimit),
    quickRevealTimeoutSecs: p.quickRevealTimeoutSecs,
    quickDealTtlSecs: p.quickDealTtlSecs,
  });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  const build = (): Built => {
    const houseEdgeBps = int(f.houseEdgeBps, 0, 10_000);
    const maxLiabilityBps = int(f.maxLiabilityBps, 0, 10_000);
    const reveal = int(f.quickRevealTimeoutSecs);
    const ttl = int(f.quickDealTtlSecs);
    const limit = toBase(f.quickDailyLimit);
    if (Number.isNaN(houseEdgeBps) || Number.isNaN(maxLiabilityBps))
      return { error: "Basis points are whole numbers from 0 to 10000." };
    if (Number.isNaN(reveal) || Number.isNaN(ttl)) return { error: "Times are whole seconds." };
    if (limit === null) return { error: "The daily limit is a tUSDC amount." };
    return {
      params: {
        houseEdgeBps,
        maxLiabilityBps,
        quickDailyLimit: limit,
        quickRevealTimeoutSecs: String(reveal),
        quickDealTtlSecs: String(ttl),
      },
    };
  };

  return (
    <ActionForm
      ctx={ctx}
      action="update_config"
      title="Quick rules"
      about="House edge, vault payout cap, daily limit per player and deal timers. Applies to new deals."
      wide
      cols="grid-cols-2 lg:grid-cols-5"
      build={build}
      confirm={(x) =>
        `Quick rules change for every player: house edge ${(x.houseEdgeBps as number) / 100}%, max payout ${(x.maxLiabilityBps as number) / 100}% of the free vault, daily limit ${tusdc(x.quickDailyLimit as string)}, deal open ${secs(x.quickDealTtlSecs as string)}.`
      }
    >
      <Input
        label="House edge"
        suffix="bps"
        hint={`100 bps = 1%, now ${p.houseEdgeBps / 100}%`}
        value={f.houseEdgeBps}
        onChange={set("houseEdgeBps")}
      />
      <Input
        label="Max payout per prediction"
        suffix="bps"
        hint={`Of the free vault, now ${p.maxLiabilityBps / 100}%`}
        value={f.maxLiabilityBps}
        onChange={set("maxLiabilityBps")}
      />
      <Input
        label="Daily limit per player"
        suffix="tUSDC"
        hint={`Now ${tusdc(p.quickDailyLimit)}`}
        value={f.quickDailyLimit}
        onChange={set("quickDailyLimit")}
      />
      <Input
        label="Timeout before a claim"
        suffix="seconds"
        hint={`Now ${secs(p.quickRevealTimeoutSecs)}`}
        value={f.quickRevealTimeoutSecs}
        onChange={set("quickRevealTimeoutSecs")}
      />
      <Input
        className="col-span-2 lg:col-span-1"
        label="Deal open for"
        suffix="seconds"
        hint={`Now ${secs(p.quickDealTtlSecs)}`}
        value={f.quickDealTtlSecs}
        onChange={set("quickDealTtlSecs")}
      />
    </ActionForm>
  );
}

// ---------- Card set stake ----------

function StakeForm({ ctx, sets }: { ctx: Ctx; sets: AdminSet[] }) {
  const quick = sets.filter((s) => s.kind === "quick");
  const [setId, setSetId] = useState(quick[0] ? String(quick[0].setId) : "");
  const current = quick.find((s) => String(s.setId) === setId);
  const [stake, setStake] = useState(fromBase(current?.stake));
  return (
    <ActionForm
      ctx={ctx}
      action="set_card_set_stake"
      cols="grid-cols-2"
      title="Stake per card in a Quick set"
      about="Every prediction on this set uses this stake. Players never pick it."
      build={() => {
        if (setId === "") return { error: "Pick a Quick set." };
        const s = toBase(stake);
        if (s === null || s === "0") return { error: "The stake is a tUSDC amount above 0." };
        return { params: { setId: Number(setId), stake: s } };
      }}
      confirm={(p) =>
        `Set ${p.setId}: stake ${tusdc(current?.stake)} becomes ${tusdc(p.stake as string)}.`
      }
    >
      <Field label="Quick set" className="col-span-2 sm:col-span-1">
        {(id) => (
          <select
            id={id}
            value={setId}
            onChange={(e) => {
              setSetId(e.target.value);
              setStake(fromBase(quick.find((s) => String(s.setId) === e.target.value)?.stake));
            }}
            className={SELECT}
          >
            {quick.length === 0 && <option value="">No Quick sets</option>}
            {quick.map((s) => (
              <option key={s.setId} value={s.setId}>
                Set {s.setId} (now {tusdc(s.stake)}, {s.left ?? UNKNOWN} cards left)
              </option>
            ))}
          </select>
        )}
      </Field>
      <Input
        label="Stake per card"
        suffix="tUSDC"
        placeholder="0"
        value={stake}
        onChange={setStake}
      />
      <Readout label="Stake now" value={tusdc(current?.stake)} />
      <Readout
        className="col-span-2 sm:col-span-1"
        label="Cards left"
        value={current ? `${current.left ?? UNKNOWN} of ${current.leafCount}` : UNKNOWN}
      />
    </ActionForm>
  );
}

// ---------- Fund the house ----------

function FundForm({ ctx }: { ctx: Ctx }) {
  const [amount, setAmount] = useState("");
  return (
    <ActionForm
      ctx={ctx}
      action="fund_house"
      cols="grid-cols-2"
      title="Fund the house vault"
      about="Moves tUSDC from your wallet into the house vault that pays Quick predictions."
      build={() => {
        const a = toBase(amount);
        if (a === null || a === "0") return { error: "Enter a tUSDC amount above 0." };
        return { params: { amount: a } };
      }}
      confirm={(p) => `Send ${tusdc(p.amount as string)} from your wallet to the house vault.`}
    >
      <Input
        className="col-span-2 sm:col-span-1"
        label="Amount"
        suffix="tUSDC"
        placeholder="0"
        value={amount}
        onChange={setAmount}
      />
      <Readout label="Vault now" value={tusdc(ctx.overview.vault.balance)} />
      <Readout
        label="Reserved for open predictions"
        value={tusdc(ctx.overview.vault.reservedLiability)}
      />
      <Readout
        className="col-span-2 sm:col-span-1"
        label="Funded in total"
        value={tusdc(ctx.overview.vault.totalFunded)}
      />
    </ActionForm>
  );
}

/** Every action the backend supports (backend/src/admin/service.ts ACTIONS). */
export function Actions(ctx: Ctx & { refreshKey: number }) {
  const sets = useLoad(() => adminReads.sets(ctx.token), ctx.onExpired, ctx.refreshKey);
  const list = sets.data?.sets ?? [];
  // Forms prefill once, when they mount; they stay mounted so a result stays on screen.
  return (
    <div className={`${GRID} grid-cols-1 lg:grid-cols-2`}>
      <PauseForm ctx={ctx} />
      <FundForm ctx={ctx} />
      <ScheduleForm ctx={ctx} sets={list} />
      {sets.data ? (
        <StakeForm ctx={ctx} sets={list} />
      ) : (
        <section className="flex min-w-0 flex-col bg-surface-2">
          <div className={HEAD}>
            <h2>Stake per card in a Quick set</h2>
          </div>
          <p className="flex items-center gap-2 px-3 py-2 text-xs text-white/55">
            {sets.loading && <Spinner />}
            {sets.loading ? "Loading card sets…" : UNKNOWN}
          </p>
        </section>
      )}
      <QuickConfigForm ctx={ctx} />
      <RoyaleForm ctx={ctx} />
      <AlertWhen message={sets.error && `Card sets could not load. ${sets.error}`} />
    </div>
  );
}
