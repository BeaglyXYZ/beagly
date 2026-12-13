import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isPrivateRoomId,
  PRIVATE_ROOM_ID_MIN,
  randomPublicRoomId,
  roomsToSchedule,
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
  assert.deepEqual(
    plan.map(({ entry, startTs }) => ({ entry, startTs })),
    [{ entry: 1_000_000n, startTs: 1_800 }],
  );
  assert.equal(isPrivateRoomId(plan[0]?.roomId as bigint), false);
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

test("public room ids are random and below 2^63, private ids start at 2^63", () => {
  const ids = Array.from({ length: 1_000 }, randomPublicRoomId);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.ok(id > 0n && id < PRIVATE_ROOM_ID_MIN);
    assert.equal(isPrivateRoomId(id), false);
  }
  assert.ok(ids.some((id) => id > 1n << 61n));
  assert.equal(isPrivateRoomId(PRIVATE_ROOM_ID_MIN), true);
});
