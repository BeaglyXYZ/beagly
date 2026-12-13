import assert from "node:assert/strict";
import { test } from "node:test";
import { CARD_SET_DISCRIMINATOR, CardSetKind, getCardSetEncoder } from "@beagly/client";
import { address } from "@solana/kit";
import {
  CARD_SET_OFFSETS,
  dailyRunway,
  decodeCardSetCounters,
  fiftyFiftyCapacity,
  runway,
} from "./inventory.ts";

const DAY = 86_400_000;

/** A CardSet encoded by the Codama client, so the fixed offsets are checked against the real layout. */
function fixture() {
  return new Uint8Array(
    getCardSetEncoder().encode({
      version: 1,
      setId: 3,
      kind: CardSetKind.Quick,
      merkleRoot: new Uint8Array(32).fill(7),
      leafCount: 1200,
      depth: 11,
      pRugBps: 5000,
      ruleVersion: 2,
      stake: 1_000_000n,
      publisher: address("D2QBMU7MQbS5nysejLHnL27P7cadUV11pYh9mnDshZAK"),
      publishedAt: 1_765_555_200n,
      drawNonce: 0x0102030405060708n,
      usedCount: 417,
      bump: 254,
      reserved: new Uint8Array(64),
      used: new Uint8Array(150),
    }),
  );
}

test("decodes CardSet counters at the documented offsets", () => {
  const b = fixture();
  assert.deepEqual(CARD_SET_OFFSETS, {
    setId: 9,
    kind: 13,
    leafCount: 46,
    publishedAt: 95,
    drawNonce: 103,
    usedCount: 111,
  });
  assert.deepEqual(decodeCardSetCounters(b), {
    setId: 3,
    kind: "quick",
    leafCount: 1200,
    usedCount: 417,
    drawNonce: 0x0102030405060708n,
    publishedAt: 1_765_555_200,
  });
  // Raw little-endian bytes, independent of the encoder.
  assert.deepEqual([...b.subarray(111, 115)], [0xa1, 0x01, 0, 0]);
  assert.deepEqual([...b.subarray(46, 50)], [0xb0, 0x04, 0, 0]);
  assert.deepEqual([...b.subarray(0, 8)], [...CARD_SET_DISCRIMINATOR]);
});

test("rejects a foreign or short account", () => {
  const b = fixture();
  b[0] = (b[0] as number) ^ 0xff;
  assert.throws(() => decodeCardSetCounters(b), /not a CardSet/);
  assert.throws(() => decodeCardSetCounters(fixture().subarray(0, 100)), /too short/);
});

test("50:50 capacity is twice the smaller label", () => {
  assert.equal(fiftyFiftyCapacity(120, 340), 240);
  assert.equal(fiftyFiftyCapacity(0, 50), 0);
  assert.equal(fiftyFiftyCapacity(7, 7), 14);
});

test("runway: rate over the window, days left and warnings", () => {
  const pub = Date.UTC(2026, 11, 12);
  const r = runway({
    leafCount: 1200,
    used: 400,
    publishedAtMs: pub,
    sinceMs: pub,
    nowMs: pub + 4 * DAY,
  });
  assert.equal(r.remaining, 800);
  assert.equal(r.usedPerDay, 100);
  assert.equal(r.daysLeft, 8);
  assert.deepEqual(r.warn, []);

  // Nothing used: no rate, no days-left warning.
  const idle = runway({
    leafCount: 400,
    used: 0,
    publishedAtMs: pub,
    sinceMs: pub,
    nowMs: pub + DAY,
  });
  assert.equal(idle.daysLeft, null);
  assert.deepEqual(idle.warn, []);

  // --since before the publish counts from the publish.
  const early = runway({
    leafCount: 400,
    used: 100,
    publishedAtMs: pub,
    sinceMs: pub - 10 * DAY,
    nowMs: pub + 2 * DAY,
  });
  assert.equal(early.usedPerDay, 50);

  // Under 20% left and under 3 days left.
  const low = runway({
    leafCount: 1000,
    used: 900,
    publishedAtMs: pub,
    sinceMs: pub,
    nowMs: pub + 9 * DAY,
  });
  assert.equal(low.daysLeft, 1);
  assert.equal(low.warn.length, 2);
});

test("daily runway follows the day mapping of src/actions (day 1 = UTC day after publish)", () => {
  const pub = Date.UTC(2026, 11, 12, 16, 30) / 1000; // set 4 published 12 Dec 16:30 UTC
  const before = dailyRunway(100, pub, Date.UTC(2026, 11, 12, 23));
  assert.equal(before.firstDay, "2026-12-13");
  assert.equal(before.lastDay, "2027-03-22");
  assert.equal(before.daysPlayed, 0);
  assert.equal(before.daysRemaining, 100);

  const day1 = dailyRunway(100, pub, Date.UTC(2026, 11, 13, 10));
  assert.equal(day1.daysPlayed, 1);
  assert.equal(day1.daysRemaining, 99);
  assert.deepEqual(day1.warn, []);

  const late = dailyRunway(100, pub, Date.UTC(2027, 2, 21, 1));
  assert.equal(late.daysRemaining, 1);
  assert.equal(late.warn.length, 2);

  const after = dailyRunway(100, pub, Date.UTC(2027, 5, 1));
  assert.equal(after.daysPlayed, 100);
  assert.equal(after.daysRemaining, 0);
});
