import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isPrivateRoomId,
  PRIVATE_ROOM_ID_MIN,
  roomsToSchedule,
  scheduledRoomId,
} from "./schedule.ts";

const settings = {
  allowedEntries: [1_000_000n, 5_000_000n, 0n, 0n],
  minLeadSecs: 0,
  maxLeadSecs: 86_400,
};

test("one upcoming public room per scheduled entry, on the next slot of the interval", () => {
  const plan = roomsToSchedule({
    now: 1_000,
    everySecs: 600,
    entries: [1_000_000n],
    settings,
    upcoming: [],
  });
  assert.deepEqual(plan, [
    { entry: 1_000_000n, startTs: 1_800, roomId: scheduledRoomId(1_800, 0) },
  ]);
});

test("nothing is scheduled while an upcoming room for that entry is open", () => {
  const plan = roomsToSchedule({
    now: 1_000,
    everySecs: 600,
    entries: [1_000_000n, 5_000_000n],
    settings,
    upcoming: [{ entry: 1_000_000n, startTs: 1_200 }],
  });
  assert.deepEqual(
    plan.map((p) => p.entry),
    [5_000_000n],
  );
});

test("a slot too close to now moves to the next one, and lead limits are kept", () => {
  const plan = roomsToSchedule({
    now: 1_190,
    everySecs: 600,
    entries: [1_000_000n],
    settings,
    upcoming: [],
  });
  assert.equal(plan[0]?.startTs, 1_800);
  const lead = roomsToSchedule({
    now: 1_000,
    everySecs: 600,
    entries: [1_000_000n],
    settings: { ...settings, minLeadSecs: 900 },
    upcoming: [],
  });
  assert.equal(lead[0]?.startTs, 2_400);
  const tooFar = roomsToSchedule({
    now: 1_000,
    everySecs: 600,
    entries: [1_000_000n],
    settings: { ...settings, maxLeadSecs: 100 },
    upcoming: [],
  });
  assert.deepEqual(tooFar, []);
});

test("entries the settings do not allow are never scheduled", () => {
  const plan = roomsToSchedule({
    now: 1_000,
    everySecs: 600,
    entries: [2_000_000n],
    settings,
    upcoming: [],
  });
  assert.deepEqual(plan, []);
});

test("scheduled and private room ids never collide", () => {
  const id = scheduledRoomId(4_102_444_800, 3);
  assert.ok(id < PRIVATE_ROOM_ID_MIN);
  assert.equal(isPrivateRoomId(id), false);
  assert.equal(isPrivateRoomId(PRIVATE_ROOM_ID_MIN), true);
  assert.notEqual(scheduledRoomId(1_800, 0), scheduledRoomId(1_800, 1));
});
