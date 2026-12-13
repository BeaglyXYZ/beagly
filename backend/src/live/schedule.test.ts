import assert from "node:assert/strict";
import { test } from "node:test";
import { R6_V1, R7_V1 } from "../data/rules.ts";
import {
  cardDueAt,
  LIVE,
  nextAction,
  nextDueAt,
  type PoolState,
  prioritize,
  type Stage,
  settleDueAt,
  snapshotDueAt,
  stageDueAt,
} from "./schedule.ts";

const H = 3600;
const D = 24 * H;
const T0 = Date.parse("2026-12-12T10:20:00Z") / 1000; // not on an hour
const st = (stage: Stage, o: Partial<PoolState> = {}): PoolState => ({
  t0: T0,
  stage,
  attempts: 0,
  retryAt: null,
  ...o,
});

test("due times: T0+24h read, card after the last card candle closes, settles after each horizon", () => {
  assert.equal(snapshotDueAt(T0), T0 + D);
  // Last candle starting before 10:20 next day is 10:00, it closes at 11:00; +5 min.
  assert.equal(cardDueAt(T0), Date.parse("2026-12-13T11:05:00Z") / 1000);
  // T0 exactly on the hour: the last card candle closes at T0+24h itself.
  const t = Date.parse("2026-12-12T10:00:00Z") / 1000;
  assert.equal(cardDueAt(t), t + D + LIVE.cardDelayS);
  assert.equal(settleDueAt(T0, R6_V1), T0 + 7 * D + H);
  assert.equal(settleDueAt(T0, R7_V1), T0 + 30 * D + H);
  assert.equal(stageDueAt(T0, "carded"), settleDueAt(T0, R6_V1));
  assert.equal(stageDueAt(T0, "settled_7d"), settleDueAt(T0, R7_V1));
  for (const s of ["settled_30d", "ignored", "not_qualifying", "missed", "failed"] as Stage[]) {
    assert.equal(stageDueAt(T0, s), null);
    assert.equal(nextDueAt(st(s)), null);
    assert.deepEqual(nextAction(st(s), T0 + 60 * D), { kind: "done" });
  }
});

test("the T0+24h read happens only inside [T0+24h, T0+24h+lag]; later it is missed", () => {
  assert.deepEqual(nextAction(st("waiting_24h"), T0 + D - 1), { kind: "wait", until: T0 + D });
  assert.deepEqual(nextAction(st("waiting_24h"), T0 + D), { kind: "snapshot24h" });
  assert.deepEqual(nextAction(st("waiting_24h"), T0 + D + LIVE.lagS), { kind: "snapshot24h" });
  assert.deepEqual(nextAction(st("waiting_24h"), T0 + D + LIVE.lagS + 1), { kind: "missed" });
  // A worker that was down for a week finds the pool missed, never reads it late.
  assert.deepEqual(nextAction(st("waiting_24h"), T0 + 7 * D), { kind: "missed" });
});

test("card and settle actions in order, each only once its time has come", () => {
  assert.equal(nextAction(st("recorded_24h"), cardDueAt(T0) - 1).kind, "wait");
  assert.deepEqual(nextAction(st("recorded_24h"), cardDueAt(T0)), { kind: "card" });
  assert.equal(nextAction(st("carded"), T0 + 7 * D).kind, "wait"); // horizon reached, delay not yet
  assert.deepEqual(nextAction(st("carded"), T0 + 7 * D + H), { kind: "settle", rule: R6_V1 });
  assert.equal(nextAction(st("settled_7d"), T0 + 30 * D).kind, "wait");
  assert.deepEqual(nextAction(st("settled_7d"), T0 + 30 * D + H), { kind: "settle", rule: R7_V1 });
});

test("retries wait for retryAt, then give up after maxAttempts", () => {
  const now = cardDueAt(T0) + 10;
  const retrying = st("recorded_24h", { attempts: 1, retryAt: now + LIVE.retryS });
  assert.deepEqual(nextAction(retrying, now), { kind: "wait", until: now + LIVE.retryS });
  assert.equal(nextDueAt(retrying), now + LIVE.retryS);
  assert.deepEqual(nextAction(retrying, now + LIVE.retryS), { kind: "card" });
  assert.deepEqual(nextAction(st("carded", { attempts: LIVE.maxAttempts }), T0 + 8 * D), {
    kind: "give_up",
  });
  // A retry time earlier than the stage's due time does not pull the work forward.
  assert.equal(nextDueAt(st("carded", { retryAt: T0 })), settleDueAt(T0, R6_V1));
});

test("prioritize: cards, then settles, then the new T0+24h reads; waiting pools dropped", () => {
  const now = T0 + 40 * D;
  const old = T0 - 39 * D; // its T0+24h is long gone; settles due
  const fresh = now - D - 60; // T0+24h one minute ago
  const pools = [
    { ...st("settled_7d"), id: "settle30" },
    { ...st("carded", { t0: old }), id: "settle7" },
    { ...st("recorded_24h", { t0: now - 2 * D }), id: "card" },
    { ...st("waiting_24h", { t0: fresh }), id: "snap" },
    { ...st("waiting_24h", { t0: now }), id: "not-yet" },
  ];
  assert.deepEqual(
    prioritize(pools, now).map((p) => p.id),
    ["card", "settle7", "settle30", "snap"],
  );
});

test("prioritize: a flood of due T0+24h reads never pushes a card or a settle behind it", () => {
  const now = T0 + 40 * D;
  const reads = Array.from({ length: 500 }, (_, i) => ({
    ...st("waiting_24h", { t0: now - D - 60 - i }),
    id: `snap${i}`,
  }));
  const pools = [
    ...reads,
    { ...st("recorded_24h", { t0: now - 2 * D }), id: "card" },
    { ...st("carded", { t0: T0 - 39 * D }), id: "settle7" },
  ];
  const order = prioritize(pools, now).map((p) => p.id);
  assert.deepEqual(order.slice(0, 2), ["card", "settle7"]);
  assert.equal(order.length, 502);
  // inside the reads, the one closest to its window's end comes first
  assert.equal(order[2], "snap499");
});
