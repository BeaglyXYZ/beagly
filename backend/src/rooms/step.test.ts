import assert from "node:assert/strict";
import { test } from "node:test";
import { nextDrawAt, nextStep, type RoomFacts, urgent } from "./step.ts";

const base: RoomFacts = {
  status: "Open",
  startTs: 1000,
  deadline: 1300,
  playerCount: 3,
  alive: 0,
  committed: 0,
  revealed: 0,
  claimed: 0,
  seedSlot: 0n,
  pickDeadline: 0,
  revealDeadline: 0,
  round: 0,
  stuckTimeoutSecs: 300,
};
const picking: RoomFacts = {
  ...base,
  status: "Picking",
  alive: 0b111,
  pickDeadline: 1100,
  revealDeadline: 1115,
  deadline: 1415,
};
const at = (now: number, slot = 10n) => ({ now, slot });

test("an open room waits for its start, then starts with 2+ players or is cancelled", () => {
  assert.deepEqual(nextStep(base, at(999), []), { kind: "wait" });
  assert.deepEqual(nextStep(base, at(1000), []), { kind: "start" });
  assert.deepEqual(nextStep({ ...base, playerCount: 1 }, at(1000), []), { kind: "cancel" });
  assert.deepEqual(nextStep({ ...base, playerCount: 0 }, at(1000), []), { kind: "cancel" });
});

test("a draw waits for a slot past the seed slot", () => {
  const r: RoomFacts = { ...base, status: "AwaitingDraw", seedSlot: 10n };
  assert.deepEqual(nextStep(r, at(1001, 10n), []), { kind: "wait" });
  assert.deepEqual(nextStep(r, at(1001, 11n), []), { kind: "draw" });
});

const nextRound: RoomFacts = {
  ...base,
  status: "AwaitingDraw",
  round: 1,
  seedSlot: 10n,
  deadline: 1500 + 300,
};

test("after a settled round the draw waits ROOM_REVIEW_SECS from the queue time, then fires", () => {
  assert.deepEqual(nextStep(nextRound, at(1501, 11n), [], 10), { kind: "wait" });
  assert.deepEqual(nextStep(nextRound, at(1509, 11n), [], 10), { kind: "wait" });
  assert.deepEqual(nextStep(nextRound, at(1510, 11n), [], 10), { kind: "draw" });
  assert.deepEqual(nextStep(nextRound, at(1510, 10n), [], 10), { kind: "wait" });
});

test("the first round's draw is not delayed by the review pause", () => {
  const first: RoomFacts = { ...nextRound, round: 0 };
  assert.deepEqual(nextStep(first, at(1501, 11n), [], 10), { kind: "draw" });
});

test("ROOM_REVIEW_SECS=0 draws as soon as the seed slot has passed", () => {
  assert.deepEqual(nextStep(nextRound, at(1500, 11n), [], 0), { kind: "draw" });
  assert.deepEqual(nextStep(nextRound, at(1500, 11n), []), { kind: "draw" });
});

test("a 30 s review pause never reaches the stuck deadline (stuck_timeout_secs >= round + 60)", () => {
  const tight: RoomFacts = { ...nextRound, stuckTimeoutSecs: 90, deadline: 1500 + 90 };
  assert.deepEqual(nextStep(tight, at(1530, 11n), [], 30), { kind: "draw" });
  assert.deepEqual(nextStep(tight, at(1590, 11n), [], 30), { kind: "cancel" });
});

test("nextDrawAt: queue time plus the review pause, only while awaiting a draw after round 1", () => {
  assert.equal(nextDrawAt(nextRound, 10), 1510);
  assert.equal(nextDrawAt(nextRound, 0), 1500);
  assert.equal(nextDrawAt({ ...nextRound, round: 0 }, 10), null);
  assert.equal(nextDrawAt({ ...nextRound, status: "Picking" }, 10), null);
});

test("urgent: the review pause keeps the fast tick", () => {
  assert.equal(urgent({ status: "AwaitingDraw", startTs: 1000 }, 1505), true);
});

test("held picks are revealed only once the pick window closed or every alive player committed", () => {
  const r = { ...picking, committed: 0b011 };
  assert.deepEqual(nextStep(r, at(1050), [0, 1]), { kind: "wait" });
  assert.deepEqual(nextStep(r, at(1100), [0, 1]), { kind: "reveal", indices: [0, 1] });
  const all = { ...picking, committed: 0b111 };
  assert.deepEqual(nextStep(all, at(1050), [0, 1, 2]), { kind: "reveal", indices: [0, 1, 2] });
});

test("only committed, unrevealed picks are revealed, and none after the reveal deadline", () => {
  const r = { ...picking, committed: 0b011, revealed: 0b001 };
  assert.deepEqual(nextStep(r, at(1100), [0, 1, 2]), { kind: "reveal", indices: [1] });
  assert.deepEqual(nextStep(r, at(1115), [0, 1, 2]), { kind: "settle" });
});

test("the round settles as soon as every committed pick is revealed after the window", () => {
  const r = { ...picking, committed: 0b011, revealed: 0b011 };
  assert.deepEqual(nextStep(r, at(1050), []), { kind: "wait" });
  assert.deepEqual(nextStep(r, at(1100), []), { kind: "settle" });
  const early = { ...picking, committed: 0b111, revealed: 0b111 };
  assert.deepEqual(nextStep(early, at(1020), []), { kind: "settle" });
});

test("a pick the server does not hold waits for the reveal deadline", () => {
  const r = { ...picking, committed: 0b111, revealed: 0b011 };
  assert.deepEqual(nextStep(r, at(1100), []), { kind: "wait" });
  assert.deepEqual(nextStep(r, at(1115), []), { kind: "settle" });
});

test("a started room stuck past its deadline is cancelled", () => {
  assert.deepEqual(nextStep({ ...picking, committed: 0 }, at(1415), []), { kind: "cancel" });
  const r: RoomFacts = { ...base, status: "AwaitingDraw", seedSlot: 99n, deadline: 1300 };
  assert.deepEqual(nextStep(r, at(1300, 50n), []), { kind: "cancel" });
});

test("an ended room is claimed for every unclaimed player, then closed", () => {
  const done: RoomFacts = { ...base, status: "Finished", alive: 0b001, claimed: 0b010 };
  assert.deepEqual(nextStep(done, at(2000), []), { kind: "claim", indices: [0, 2] });
  assert.deepEqual(nextStep({ ...done, claimed: 0b111 }, at(2000), []), { kind: "close" });
  const cancelled: RoomFacts = { ...base, status: "Cancelled", playerCount: 0 };
  assert.deepEqual(nextStep(cancelled, at(2000), []), { kind: "close" });
});

test("urgent: a live room, or an open one within 15 s of its start, needs the fast tick", () => {
  assert.equal(urgent({ status: "Open", startTs: 1000 }, 900), false);
  assert.equal(urgent({ status: "Open", startTs: 1000 }, 985), true);
  assert.equal(urgent({ status: "Open", startTs: 1000 }, 1010), true);
  assert.equal(urgent({ status: "AwaitingDraw", startTs: 1000 }, 1010), true);
  assert.equal(urgent({ status: "Picking", startTs: 1000 }, 5000), true);
  assert.equal(urgent({ status: "Finished", startTs: 1000 }, 1010), false);
  assert.equal(urgent({ status: "Cancelled", startTs: 1000 }, 990), false);
});
