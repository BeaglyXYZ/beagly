"use client";

import { type ReactNode, useId, useState } from "react";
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
import type { AdminAction, AdminOverview, AdminSet } from "@/lib/admin/types";
import { AUTHORITY_ONLY, PAUSE_BITS } from "@/lib/admin/types";
import { explorer } from "@/lib/env";
import { tusdc } from "@/lib/format";
import { Button, Notice, Panel, secs, useLoad, when } from "./ui";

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

/** Whole number in [min, max], else NaN. */
const int = (s: string, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const t = s.trim();
  if (!/^\d+$/.test(t)) return Number.NaN;
  const n = Number(t);
  return n >= min && n <= max ? n : Number.NaN;
};

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-white/60">
        {label}
      </label>
      {children(id)}
      {hint && <span className="text-xs text-white/45">{hint}</span>}
    </div>
  );
}

const inputCls =
  "w-full rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm tabular-nums outline-none focus:border-accent";

function Input({
  label,
  hint,
  value,
  onChange,
  suffix,
  type = "text",
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  type?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <div className="flex items-center gap-2">
          <input
            id={id}
            type={type}
            inputMode={type === "text" ? "decimal" : undefined}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={inputCls}
          />
          {suffix && <span className="shrink-0 text-xs text-white/55">{suffix}</span>}
        </div>
      )}
    </Field>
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
  children,
}: {
  ctx: Ctx;
  action: AdminAction;
  title: string;
  about: ReactNode;
  confirm?: (p: Record<string, unknown>) => string;
  build: () => Built;
  children: ReactNode;
}) {
  const w = useBeaglyWallet();
  const [armed, setArmed] = useState<string | null>(null);
  const [step, setStep] = useState<ActionStep | null>(null);
  const [error, setError] = useState<{ text: string; signature?: string } | null>(null);
  const [done, setDone] = useState<ActionResult | null>(null);
  const authorityOnly = AUTHORITY_ONLY.has(action);
  const blocked = authorityOnly && !ctx.isAuthority;

  async function submit() {
    setError(null);
    setDone(null);
    const b = build();
    if ("error" in b) {
      setArmed(null);
      setError({ text: b.error });
      return;
    }
    if (confirm && !armed) {
      setArmed(confirm(b.params));
      return;
    }
    setArmed(null);
    if (!w.signer) {
      setError({ text: "This wallet cannot sign transactions." });
      return;
    }
    try {
      const r = await runAction(ctx.token, w.signer, action, b.params, setStep);
      setDone(r);
      ctx.onDone();
    } catch (e) {
      const signature = (e as { signature?: string }).signature;
      if ((e as { status?: number }).status === 401) ctx.onExpired();
      setError({ text: adminErrorText(e), signature });
      if (signature) ctx.onDone();
    } finally {
      setStep(null);
    }
  }

  const busy = step !== null;
  return (
    <Panel
      title={title}
      aside={
        authorityOnly && (
          <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent">
            Authority only
          </span>
        )
      }
    >
      <p className="mb-3 text-sm text-white/60">{about}</p>
      <fieldset
        disabled={busy || blocked}
        onChange={() => setArmed(null)}
        className="grid grid-cols-1 gap-3 disabled:opacity-60 sm:grid-cols-2"
      >
        {children}
      </fieldset>
      <div className="mt-4 flex flex-col gap-2">
        {blocked && (
          <Notice>
            Only the Config authority wallet can do this. You are signed in as an admin.
          </Notice>
        )}
        {armed && (
          <Notice tone="error">
            {armed} Click “Confirm and sign” to go ahead, or change a field to start over.
          </Notice>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            tone={armed ? "danger" : "primary"}
            disabled={busy || blocked}
            onClick={() => void submit()}
          >
            {busy ? STEP[step] : armed ? "Confirm and sign" : confirm ? "Review" : "Sign and send"}
          </Button>
          {armed && !busy && <Button onClick={() => setArmed(null)}>Cancel</Button>}
        </div>
        {done && (
          <Notice tone={done.status === "confirmed" ? "ok" : "error"}>
            {done.status === "confirmed"
              ? `Done. Confirmed on Solana and logged as #${done.id}.`
              : `The transaction landed but failed on Solana. Logged as #${done.id}.`}{" "}
            <a
              href={explorer("tx", done.signature)}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              View on Explorer
            </a>
          </Notice>
        )}
        {error && (
          <Notice tone="error">
            {error.text}{" "}
            {error.signature && (
              <a
                href={explorer("tx", error.signature)}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                View the transaction on Explorer
              </a>
            )}
          </Notice>
        )}
      </div>
    </Panel>
  );
}

// ---------- Pause ----------

function PauseForm({ ctx }: { ctx: Ctx }) {
  const [mask, setMask] = useState(ctx.overview.config.paused);
  const names = (m: number) =>
    PAUSE_BITS.filter((p) => m & p.bit)
      .map((p) => p.label)
      .join(", ") || "nothing";
  return (
    <ActionForm
      ctx={ctx}
      action="set_pause"
      title="Pause or open play"
      about="Pausing stops new play in a mode. Settles, claims and withdrawals keep working."
      build={() =>
        mask === ctx.overview.config.paused
          ? { error: "Nothing changed. Tick or untick a mode first." }
          : { params: { paused: mask } }
      }
      confirm={() =>
        `Paused after this: ${names(mask)}. Now: ${names(ctx.overview.config.paused)}.`
      }
    >
      <div className="flex flex-col gap-2 sm:col-span-2">
        {PAUSE_BITS.map((p) => (
          <label key={p.bit} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={(mask & p.bit) !== 0}
              onChange={(e) => setMask(e.target.checked ? mask | p.bit : mask & ~p.bit)}
              className="size-4 accent-[var(--rug)]"
            />
            Pause {p.label}
          </label>
        ))}
      </div>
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
      about="Timing and rules for new rooms. Rooms already scheduled keep the rules they started with."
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
        hint="After the pick deadline."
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
        hint={`100 bps = 1%. Now ${f.feeBps === "" ? "—" : `${Number(f.feeBps) / 100}%`}.`}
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
      <div className="sm:col-span-2">
        <p className="mb-1 text-xs text-white/60">Entries allowed (up to 4, empty = unused)</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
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
        </div>
      </div>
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
      about={
        <>
          A public Battle Royale room with the current settings. Your wallet pays the room rent and
          gets it back when the room closes.
          {r && ` Start between ${secs(minLead)} and ${secs(maxLead)} from now.`}
        </>
      }
      build={build}
    >
      <Field label="Entry">
        {(id) => (
          <select
            id={id}
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            className={inputCls}
          >
            {entries.length === 0 && <option value="">No entries allowed yet</option>}
            {entries.map((e) => (
              <option key={e} value={e}>
                {tusdc(e)}
              </option>
            ))}
          </select>
        )}
      </Field>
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
            className={inputCls}
          />
        )}
      </Field>
      <Field label="Card set">
        {(id) => (
          <select
            id={id}
            value={setId}
            onChange={(e) => setSetId(e.target.value)}
            className={inputCls}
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
      about="House edge, the most the vault can owe on one prediction, the daily limit per player and the deal timers. Applies to new deals."
      build={build}
      confirm={(x) =>
        `Quick rules change for every player: house edge ${(x.houseEdgeBps as number) / 100}%, max payout ${(x.maxLiabilityBps as number) / 100}% of the free vault, daily limit ${tusdc(x.quickDailyLimit as string)}, deal open ${secs(x.quickDealTtlSecs as string)}.`
      }
    >
      <Input
        label="House edge"
        suffix="bps"
        hint={`100 bps = 1%. Now ${p.houseEdgeBps / 100}%.`}
        value={f.houseEdgeBps}
        onChange={set("houseEdgeBps")}
      />
      <Input
        label="Max payout per prediction (of the free vault)"
        suffix="bps"
        hint={`Now ${p.maxLiabilityBps / 100}%.`}
        value={f.maxLiabilityBps}
        onChange={set("maxLiabilityBps")}
      />
      <Input
        label="Daily limit per player"
        suffix="tUSDC"
        value={f.quickDailyLimit}
        onChange={set("quickDailyLimit")}
      />
      <Input
        label="Timeout before a player can claim"
        suffix="seconds"
        hint={`Now ${secs(p.quickRevealTimeoutSecs)}.`}
        value={f.quickRevealTimeoutSecs}
        onChange={set("quickRevealTimeoutSecs")}
      />
      <Input
        label="Deal open for"
        suffix="seconds"
        hint={`Now ${secs(p.quickDealTtlSecs)}.`}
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
      title="Stake per card in a Quick set"
      about="Every prediction on this set uses this stake. Players never pick the amount."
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
      <Field label="Quick set">
        {(id) => (
          <select
            id={id}
            value={setId}
            onChange={(e) => {
              setSetId(e.target.value);
              setStake(fromBase(quick.find((s) => String(s.setId) === e.target.value)?.stake));
            }}
            className={inputCls}
          >
            {quick.length === 0 && <option value="">No Quick sets</option>}
            {quick.map((s) => (
              <option key={s.setId} value={s.setId}>
                Set {s.setId} (now {tusdc(s.stake)}, {s.left ?? "—"} cards left)
              </option>
            ))}
          </select>
        )}
      </Field>
      <Input label="Stake per card" suffix="tUSDC" value={stake} onChange={setStake} />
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
      title="Fund the house vault"
      about="Moves tUSDC from your wallet's tUSDC account into the house vault that pays Quick predictions."
      build={() => {
        const a = toBase(amount);
        if (a === null || a === "0") return { error: "Enter a tUSDC amount above 0." };
        return { params: { amount: a } };
      }}
      confirm={(p) => `Send ${tusdc(p.amount as string)} from your wallet to the house vault.`}
    >
      <Input label="Amount" suffix="tUSDC" value={amount} onChange={setAmount} />
    </ActionForm>
  );
}

/** Every action the backend supports (backend/src/admin/service.ts ACTIONS). */
export function Actions(ctx: Ctx & { refreshKey: number }) {
  const sets = useLoad(() => adminReads.sets(ctx.token), ctx.onExpired, ctx.refreshKey);
  const list = sets.data?.sets ?? [];
  // Forms prefill once, when they mount; they stay mounted so a result stays on screen.
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <PauseForm ctx={ctx} />
      <FundForm ctx={ctx} />
      <ScheduleForm ctx={ctx} sets={list} />
      <RoyaleForm ctx={ctx} />
      <QuickConfigForm ctx={ctx} />
      {sets.data ? (
        <StakeForm ctx={ctx} sets={list} />
      ) : (
        <Panel title="Stake per card in a Quick set">
          <p className="text-sm text-white/60">{sets.loading ? "Loading card sets…" : "—"}</p>
        </Panel>
      )}
      {sets.error && <Notice tone="error">Card sets: {sets.error}</Notice>}
    </div>
  );
}
