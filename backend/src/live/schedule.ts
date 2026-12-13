// When each live pool needs work. Pure: no DB, no API, no clock (the caller passes `now`).
//
//   waiting_24h  ── T0+24h ............ snapshot24h: pool info, OHLCV pre-check, token info, top holders
//   recorded_24h ── ceil_hour(T0+24h)+5m  card: OHLCV (last card candle closed) + trades → card
//   carded       ── T0+7d+1h .......... settle R6v1 (the answer); the card waits for its result until then
//   settled_7d   ── T0+30d+1h ......... settle R7v1 ("what came after")
//   settled_30d, ignored, not_qualifying, missed, failed: nothing left to do.
//
// The T0+24h read must land inside [T0+24h, T0+24h+lagS]: holders, security flags and the GT score
// exist only as "now" on CoinGecko, so a later read would put a newer value on the card. A pool whose
// window passed (the worker was down, or the budget ran out) is `missed`, never read late.
import { R6_V1, R7_V1, type Rule } from "../data/rules.ts";

const H = 3600;
const D = 24 * H;

export const LIVE = {
  /** How late after T0+24h the token info / top holders read may land. Matches the card window,
   *  whose last hourly candle may close up to 59 minutes after T0+24h. */
  lagS: H,
  /** Wait after the last card candle closes, so CoinGecko has it. */
  cardDelayS: 5 * 60,
  /** Wait after a horizon before settling, so the last candle before it is indexed. */
  settleDelayS: H,
  /** Retry spacing after a failed attempt. */
  retryS: 5 * 60,
  /** Failed attempts before a stage is given up (`failed`). */
  maxAttempts: 6,
} as const;

export type Stage =
  | "waiting_24h"
  | "recorded_24h"
  | "carded"
  | "settled_7d"
  | "settled_30d"
  | "ignored"
  | "not_qualifying"
  | "missed"
  | "failed";

export const TERMINAL: ReadonlySet<Stage> = new Set([
  "settled_30d",
  "ignored",
  "not_qualifying",
  "missed",
  "failed",
]);

export interface PoolState {
  t0: number;
  stage: Stage;
  attempts: number;
  /** Earliest time of the next attempt after a failure (unix s), or null. */
  retryAt: number | null;
}

export type Action =
  | { kind: "snapshot24h" }
  | { kind: "card" }
  | { kind: "settle"; rule: Rule }
  | { kind: "missed" }
  | { kind: "give_up" }
  | { kind: "wait"; until: number }
  | { kind: "done" };

export const snapshotDueAt = (t0: number) => t0 + D;
/** The last card candle starts before T0+24h and closes at ceil_hour(T0+24h). */
export const cardDueAt = (t0: number) => Math.ceil((t0 + D) / H) * H + LIVE.cardDelayS;
export const settleDueAt = (t0: number, rule: Rule) =>
  t0 + rule.horizonDays * D + LIVE.settleDelayS;

/** The time the stage's work becomes due, ignoring retries; null for terminal stages. */
export function stageDueAt(t0: number, stage: Stage): number | null {
  switch (stage) {
    case "waiting_24h":
      return snapshotDueAt(t0);
    case "recorded_24h":
      return cardDueAt(t0);
    case "carded":
      return settleDueAt(t0, R6_V1);
    case "settled_7d":
      return settleDueAt(t0, R7_V1);
    default:
      return null;
  }
}

/** When the worker should look at this pool next (stored as live_pools.next_due_at). */
export function nextDueAt(p: PoolState): number | null {
  const due = stageDueAt(p.t0, p.stage);
  if (due === null) return null;
  return p.retryAt !== null ? Math.max(due, p.retryAt) : due;
}

/** What to do with a pool at `now`. */
export function nextAction(p: PoolState, now: number): Action {
  const due = stageDueAt(p.t0, p.stage);
  if (due === null) return { kind: "done" };
  if (p.stage === "waiting_24h" && now > due + LIVE.lagS) return { kind: "missed" };
  if (p.attempts >= LIVE.maxAttempts) return { kind: "give_up" };
  const at = p.retryAt !== null ? Math.max(due, p.retryAt) : due;
  if (now < at) return { kind: "wait", until: at };
  switch (p.stage) {
    case "waiting_24h":
      return { kind: "snapshot24h" };
    case "recorded_24h":
      return { kind: "card" };
    case "carded":
      return { kind: "settle", rule: R6_V1 };
    default:
      return { kind: "settle", rule: R7_V1 };
  }
}

/** The stage a pool moves to after a successful settle under `rule`. */
export const settledStage = (rule: Rule): Stage =>
  rule.version === R6_V1.version ? "settled_7d" : "settled_30d";

/**
 * Order of work in one tick: pools already under way first (cards, then settles), then the new
 * T0+24h reads; oldest due first inside each group. New pools arrive far faster than the daily call
 * budget can read (about 250 an hour on 13 Dec 2026), so with the reads first they would use the
 * whole budget and a pool that already passed its pre-check would never get its card or answer.
 * A T0+24h read that the budget cannot reach in its one-hour window ends `missed`, as before.
 */
export const STAGE_RANK: Partial<Record<Stage, number>> = {
  recorded_24h: 0,
  carded: 1,
  settled_7d: 1,
  waiting_24h: 2,
};

export function prioritize<T extends PoolState>(pools: T[], now: number): T[] {
  const rank = (p: T) => STAGE_RANK[p.stage] ?? 3;
  return pools
    .filter((p) => {
      const a = nextAction(p, now).kind;
      return a !== "wait" && a !== "done";
    })
    .sort((a, b) => rank(a) - rank(b) || (nextDueAt(a) ?? 0) - (nextDueAt(b) ?? 0));
}
