import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BEAGLY_PROGRAM_ADDRESS,
  DealStatus,
  getConfigSize,
  getQuickDealEncoder,
  getRoomEncoder,
  getRoomSize,
  QUICK_DEAL_DISCRIMINATOR,
  RoomStatus,
} from "@beagly/client";
import { type Address, address, type MaybeEncodedAccount } from "@solana/kit";
import { dealView, roomView } from "./chain.ts";

const PROGRAM = address(BEAGLY_PROGRAM_ADDRESS);
const SYSTEM = address("11111111111111111111111111111111");
const LOADER = address("NativeLoader1111111111111111111111111111111");
const AT = address("Dea1111111111111111111111111111111111111111");
const SET = address("FjUxephZhHxPuhZo5xkiQ8cGNC6JipY2kW8u4x5E4vXK");

const account = (owner: Address, data: Uint8Array): MaybeEncodedAccount => ({
  exists: true,
  address: AT,
  programAddress: owner,
  data,
  executable: false,
  lamports: 1n as never,
  space: BigInt(data.length),
});

const dealBytes = () =>
  new Uint8Array(
    getQuickDealEncoder().encode({
      version: 1,
      playerAccount: SET,
      cardSet: SET,
      seq: 1n,
      drawId: 1n,
      stake: 1n,
      seedSlot: 1n,
      expiresAt: 100n,
      status: DealStatus.Dealt,
      count: 2,
      cards: [3, 4, 0, 0, 0],
      sides: new Uint8Array(5),
      payouts: [0n, 0n, 0n, 0n, 0n],
      predictedAt: [0n, 0n, 0n, 0n, 0n],
      predictedMask: 1,
      settledMask: 0,
      rentPayer: SET,
      bump: 255,
    }),
  );

const roomBytes = () =>
  new Uint8Array(
    getRoomEncoder().encode({
      version: 1,
      roomId: 1n,
      creator: SET,
      private: false,
      cardSet: SET,
      entry: 1n,
      feeBps: 0,
      maxPlayers: 2,
      roundsMax: 3,
      pickTimeSecs: 10n,
      revealTimeSecs: 10n,
      stuckTimeoutSecs: 10n,
      startTs: 5n,
      status: RoomStatus.Picking,
      players: Array(16).fill(SET),
      playerCount: 2,
      alive: 2,
      round: 1,
      drawId: 1n,
      seedSlot: 1n,
      card: 7,
      pickDeadline: 20n,
      revealDeadline: 30n,
      commits: Array(16).fill(new Uint8Array(32)),
      committed: 0,
      revealed: 0,
      picks: 0,
      pot: 0n,
      fee: 0n,
      share: 0n,
      claimed: 0,
      deadline: 99n,
      rentPayer: SET,
      bump: 255,
    }),
  );

test("a Quick deal owned by the program with its discriminator is read", () => {
  assert.deepEqual(dealView(account(PROGRAM, dealBytes()), PROGRAM), {
    cardSet: SET,
    status: "Dealt",
    count: 2,
    cards: [3, 4, 0, 0, 0],
    predictedMask: 1,
    expiresAt: 100,
  });
});

test("any other account is not a Quick deal and never throws", () => {
  const configLike = new Uint8Array(getConfigSize());
  const truncated = dealBytes().slice(0, 40);
  const wrongDisc = dealBytes();
  wrongDisc[0] = (wrongDisc[0] as number) ^ 1;
  for (const acc of [
    { exists: false as const, address: AT },
    account(LOADER, new TextEncoder().encode("system_program")),
    account(SYSTEM, new Uint8Array()),
    account(PROGRAM, configLike),
    account(PROGRAM, roomBytes()),
    account(PROGRAM, wrongDisc),
    account(PROGRAM, truncated),
    account(SYSTEM, dealBytes()),
    account(PROGRAM, new Uint8Array(QUICK_DEAL_DISCRIMINATOR)),
  ])
    assert.equal(dealView(acc, PROGRAM), null);
});

test("a Room owned by the program is read; any other account is not a room", () => {
  assert.deepEqual(roomView(account(PROGRAM, roomBytes()), PROGRAM), {
    cardSet: SET,
    status: "Picking",
    round: 1,
    card: 7,
    startTs: 5,
    pickDeadline: 20,
    revealDeadline: 30,
  });
  assert.equal(getRoomSize() > 0, true);
  for (const acc of [
    { exists: false as const, address: AT },
    account(LOADER, new TextEncoder().encode("system_program")),
    account(PROGRAM, new Uint8Array(getConfigSize())),
    account(PROGRAM, dealBytes()),
    account(PROGRAM, roomBytes().slice(0, 50)),
    account(SYSTEM, roomBytes()),
  ])
    assert.equal(roomView(acc, PROGRAM), null);
});
