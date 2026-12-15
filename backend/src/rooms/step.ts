export type RoomStatusName = "Open" | "AwaitingDraw" | "Picking" | "Finished" | "Cancelled";

export interface RoomFacts {
  status: RoomStatusName;
  startTs: number;
  deadline: number;
  playerCount: number;
  alive: number;
  committed: number;
  revealed: number;
  claimed: number;
  seedSlot: bigint;
  pickDeadline: number;
  revealDeadline: number;
  /** Rounds settled so far. */
  round: number;
  stuckTimeoutSecs: number;
}

export type Step =
  | { kind: "wait" }
  | { kind: "start" }
  | { kind: "cancel" }
  | { kind: "draw" }
  | { kind: "reveal"; indices: number[] }
  | { kind: "settle" }
  | { kind: "claim"; indices: number[] }
  | { kind: "close" };

const bits = (mask: number, n: number) =>
  Array.from({ length: n }, (_, i) => i).filter((i) => (mask >>> i) & 1);

export const maskOf = (n: number) => (n >= 16 ? 0xffff : (1 << n) - 1);

/**
 * When the worker draws the next round: `queue_draw` sets `deadline = now + stuck_timeout_secs`,
 * so the queue time is `deadline - stuckTimeoutSecs`; the draw waits `reviewSecs` after it so
 * players can read the settled round. Null before round 1 and outside `AwaitingDraw`.
 */
export function nextDrawAt(
  r: Pick<RoomFacts, "status" | "round" | "deadline" | "stuckTimeoutSecs">,
  reviewSecs: number,
): number | null {
  if (r.status !== "AwaitingDraw" || r.round < 1) return null;
  return r.deadline - r.stuckTimeoutSecs + reviewSecs;
}

export function nextStep(
  r: RoomFacts,
  clock: { now: number; slot: bigint },
  heldPicks: number[],
  reviewSecs = 0,
): Step {
  const { now, slot } = clock;
  switch (r.status) {
    case "Open":
      if (now < r.startTs) return now >= r.deadline ? { kind: "cancel" } : { kind: "wait" };
      return r.playerCount >= 2 ? { kind: "start" } : { kind: "cancel" };
    case "AwaitingDraw":
      if (now >= r.deadline) return { kind: "cancel" };
      if (slot <= r.seedSlot || now < (nextDrawAt(r, reviewSecs) ?? now)) return { kind: "wait" };
      return { kind: "draw" };
    case "Picking": {
      if (now >= r.deadline) return { kind: "cancel" };
      const allIn = (r.committed & r.alive) === r.alive;
      const windowDone = now >= r.pickDeadline || allIn;
      if (windowDone && now < r.revealDeadline) {
        const indices = heldPicks
          .filter((i) => (r.committed >>> i) & 1 && !((r.revealed >>> i) & 1))
          .sort((a, b) => a - b);
        if (indices.length > 0) return { kind: "reveal", indices };
      }
      const allRevealed = (r.revealed & r.alive) === (r.committed & r.alive);
      return now >= r.revealDeadline || (windowDone && allRevealed)
        ? { kind: "settle" }
        : { kind: "wait" };
    }
    default: {
      const unclaimed = bits(maskOf(r.playerCount) & ~r.claimed, r.playerCount);
      return unclaimed.length > 0 ? { kind: "claim", indices: unclaimed } : { kind: "close" };
    }
  }
}

/** Seconds before a room's start from which the worker ticks fast. */
export const URGENT_WINDOW_SECS = 15;

/**
 * A room whose next step is due within seconds: live (draw, 15 s pick and reveal windows), or open
 * and starting soon. The worker ticks every second for these and slowly otherwise; claims and
 * close after the end are not time-critical.
 */
export function urgent(r: Pick<RoomFacts, "status" | "startTs">, now: number): boolean {
  if (r.status === "AwaitingDraw" || r.status === "Picking") return true;
  return r.status === "Open" && r.startTs - now <= URGENT_WINDOW_SECS;
}
