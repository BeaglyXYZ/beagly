import assert from "node:assert/strict";
import { test } from "node:test";
import { picksHash } from "@beagly/shared";
import { address, getAddressEncoder } from "@solana/kit";
import { SIDE_RUG, SIDE_RUN } from "./generated/index.ts";
import { findCardSetPda, findQuickDealPda } from "./pdas.ts";
import { quickMultiplier, quickPayout } from "./quick.ts";
import { PRIVATE_ROOM_ID_MIN, royaleCommitment } from "./royale.ts";
import {
  canSessionPredict,
  createSessionKey,
  MAX_SESSION_SECS,
  restoreSessionKey,
  sessionExpiry,
} from "./session.ts";

const USDC = 1_000_000n;

test("quickPayout matches the program (same values as the Rust test)", () => {
  assert.equal(quickPayout(10n * USDC, SIDE_RUG, 6_000, 300), 16_166_666n);
  assert.equal(quickPayout(10n * USDC, SIDE_RUN, 6_000, 300), 24_250_000n);
  assert.equal(quickPayout(10n * USDC, SIDE_RUN, 5_000, 0), 20n * USDC);
  assert.ok(Math.abs(quickMultiplier(SIDE_RUN, 6_000, 300) - 2.425) < 1e-12);
});

test("session key round-trips through its private bytes", async () => {
  const k = await createSessionKey();
  assert.equal(k.privateKey.length, 32);
  const again = await restoreSessionKey(k.privateKey);
  assert.equal(again.address, k.signer.address);
});

test("canSessionPredict mirrors the onchain session checks", () => {
  const key = address("11111111111111111111111111111112");
  const acct = { sessionKey: key, sessionExpiry: 1_000n, sessionLimit: 10n, sessionSpent: 4n };
  assert.equal(canSessionPredict(acct, key, 6n, 999n), true);
  assert.equal(canSessionPredict(acct, key, 7n, 999n), false, "over limit");
  assert.equal(canSessionPredict(acct, key, 1n, 1_000n), false, "expired");
  assert.equal(
    canSessionPredict(acct, address("SysvarS1otHashes111111111111111111111111111"), 1n, 0n),
    false,
  );
  assert.equal(sessionExpiry(100n, 24), 100n + 86_400n);
  assert.equal(sessionExpiry(100n, 24 * 30), 100n + MAX_SESSION_SECS);
});

test("royaleCommitment is picks_hash over the PlayerAccount address", () => {
  const player = address("SysvarS1otHashes111111111111111111111111111");
  const salt = new Uint8Array(32).fill(4);
  const expected = picksHash(7n, new Uint8Array(getAddressEncoder().encode(player)), 1, salt);
  assert.deepEqual(royaleCommitment(7n, player, 1, salt), expected);
});

test("PDA finders are deterministic and distinct", async () => {
  const [a] = await findCardSetPda(1);
  const [b] = await findCardSetPda(2);
  assert.notEqual(a, b);
  assert.equal((await findCardSetPda(1))[0], a);
  const [d0] = await findQuickDealPda(a, 0n);
  const [d1] = await findQuickDealPda(a, 1n);
  assert.notEqual(d0, d1);
});

test("PRIVATE_ROOM_ID_MIN is exactly 2^63 (the program's split point)", () => {
  assert.equal(PRIVATE_ROOM_ID_MIN, 9_223_372_036_854_775_808n);
  assert.equal(PRIVATE_ROOM_ID_MIN - 1n, BigInt.asUintN(63, -1n));
});
