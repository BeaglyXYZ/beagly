import type { RoomState } from "@beagly/shared";

// The review window between rounds: after a round settles, the server waits a few seconds
// (ROOM_REVIEW_SECS) before it draws the next card, so players can read the answer first.

/**
 * When the server draws the next card (unix seconds), or null when it did not say.
 * `RoomState.nextDrawAt` is set ROOM_REVIEW_SECS after a round settles. Only meaningful while the
 * room waits on a draw; never invented.
 */
export function nextDrawAt(room: RoomState): number | null {
  if (room.phase !== "drawing" || room.status !== "running") return null;
  const at = room.nextDrawAt;
  return typeof at === "number" && Number.isFinite(at) && at > 0 ? at : null;
}

/** Seconds left of the review window, never below 0; null when there is no window or no clock. */
export function reviewLeft(room: RoomState, now: number | null): number | null {
  const at = nextDrawAt(room);
  if (at === null || now === null) return null;
  return Math.max(0, at - now);
}

/** "Next round in 7s": whole seconds, rounded up, so it reads 1s until the moment it is due. */
export function inSecs(left: number): string {
  return `${Math.max(0, Math.ceil(left))}s`;
}

/**
 * Whether the result sheet of the round `drawId` should close on its own: the review window it
 * showed has run out, or the next card is already dealt. Only after a window was shown (`hadReview`),
 * so a server without `nextDrawAt` keeps today's behaviour; never for a room that has ended.
 */
export function shouldCloseResult(
  room: RoomState,
  drawId: string,
  hadReview: boolean,
  now: number | null,
): boolean {
  if (!hadReview || room.status !== "running") return false;
  const left = reviewLeft(room, now);
  if (left !== null) return left <= 0;
  const nextDealt =
    (room.phase === "picking" || room.phase === "revealing") && room.drawId !== drawId;
  return nextDealt;
}
