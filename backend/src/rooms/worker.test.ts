import assert from "node:assert/strict";
import { test } from "node:test";
import { BEAGLY_PROGRAM_ADDRESS, getRoomEncoder, RoomStatus } from "@beagly/client";
import {
  address,
  generateKeyPairSigner,
  type Rpc,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  SolanaError,
  type SolanaRpcApi,
} from "@solana/kit";
import type { Sql } from "../data/db.ts";
import { isRpcBusy } from "../relay/rpc.ts";
import { CLOCK_SYSVAR } from "./clock.ts";
import { createRoomWorker } from "./worker.ts";

const busy = () =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(),
    message: "Too Many Requests",
    statusCode: 429,
  });

function clockData(now: number) {
  const b = Buffer.alloc(40);
  b.writeBigUInt64LE(1_000n, 0);
  b.writeBigInt64LE(BigInt(now), 32);
  return b.toString("base64");
}

test("the worker backs off on 429, logs once, and returns to its tick when the RPC recovers", async () => {
  let limited = true;
  let reads = 0;
  const rpc = {
    getAccountInfo: (a: string) => ({
      send: async () => {
        reads++;
        assert.equal(a, CLOCK_SYSVAR);
        if (limited) throw busy();
        return { value: { data: [clockData(1_000), "base64"] } };
      },
    }),
  } as unknown as Rpc<SolanaRpcApi>;
  const noRows = (async () => []) as unknown as Sql;
  const lines: string[] = [];
  const w = createRoomWorker({
    rpc,
    relayer: await generateKeyPairSigner(),
    dataset: noRows,
    game: noRows,
    tickMs: 5_000,
    log: (l) => lines.push(l),
  });
  assert.equal(w.nextDelayMs(), 5_000);
  const delays: number[] = [];
  for (let i = 0; i < 4; i++) {
    await w.runOnce();
    delays.push(w.nextDelayMs());
  }
  assert.deepEqual(delays, [10_000, 20_000, 30_000, 30_000]);
  assert.equal(lines.filter((l) => /rate limited/.test(l)).length, 1);
  await assert.rejects(w.tick(), (e) => isRpcBusy(e));
  limited = false;
  await w.runOnce();
  assert.equal(w.nextDelayMs(), 5_000);
  assert.equal(lines.filter((l) => /recovered/.test(l)).length, 1);
  assert.equal(reads, 6);
});

test("near a room's start the worker ticks fast, whatever ROOMS_TICK_MS, and caps its 429 backoff at 3 s", async () => {
  const A = address("11111111111111111111111111111111");
  const ROOM = address("ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk");
  let startTs = 1_010;
  let status: RoomStatus = RoomStatus.Open;
  const room = () =>
    Buffer.from(
      getRoomEncoder().encode({
        version: 1,
        roomId: 1n,
        creator: A,
        private: false,
        cardSet: A,
        entry: 1_000_000n,
        feeBps: 200,
        maxPlayers: 16,
        roundsMax: 10,
        pickTimeSecs: 15n,
        revealTimeSecs: 15n,
        stuckTimeoutSecs: 600n,
        startTs: BigInt(startTs),
        status,
        players: Array(16).fill(A),
        playerCount: 0,
        alive: 0,
        round: 0,
        drawId: 0n,
        seedSlot: 2_000n,
        card: 0,
        pickDeadline: 0n,
        revealDeadline: 0n,
        commits: Array.from({ length: 16 }, () => new Uint8Array(32)),
        committed: 0,
        revealed: 0,
        picks: 0,
        pot: 0n,
        fee: 0n,
        share: 0n,
        claimed: 0,
        deadline: BigInt(startTs + 3_600),
        rentPayer: A,
        bump: 255,
      }),
    ).toString("base64");
  let limited = false;
  const rpc = {
    getAccountInfo: () => ({
      send: async () => {
        if (limited) throw busy();
        return { value: { data: [clockData(1_000), "base64"] } };
      },
    }),
    getMultipleAccounts: () => ({
      send: async () => ({
        value: [
          {
            data: [room(), "base64"],
            executable: false,
            lamports: 1n,
            owner: BEAGLY_PROGRAM_ADDRESS,
            space: 0n,
          },
        ],
      }),
    }),
  } as unknown as Rpc<SolanaRpcApi>;
  const sql = (async (strings: TemplateStringsArray) =>
    /FROM rooms WHERE closed_at IS NULL/.test(strings.join("?"))
      ? [{ room_address: ROOM, set_id: 3 }]
      : []) as unknown as Sql;
  const lines: string[] = [];
  const w = createRoomWorker({
    rpc,
    relayer: await generateKeyPairSigner(),
    dataset: sql,
    game: sql,
    tickMs: 10_000,
    log: (l) => lines.push(l),
  });
  await w.tick();
  assert.equal(w.nextDelayMs(), 1_000, lines.join("\n"));
  limited = true;
  const delays: number[] = [];
  for (let i = 0; i < 4; i++) {
    await w.runOnce();
    delays.push(w.nextDelayMs());
  }
  assert.deepEqual(delays, [2_000, 3_000, 3_000, 3_000]);
  limited = false;
  await w.runOnce();
  assert.equal(w.nextDelayMs(), 1_000);
  // A live round (waiting for its draw slot) long after the start: still fast, still capped.
  status = RoomStatus.AwaitingDraw;
  startTs = 500;
  await w.tick();
  assert.equal(w.nextDelayMs(), 1_000, lines.join("\n"));
  limited = true;
  await w.runOnce();
  await w.runOnce();
  await w.runOnce();
  assert.equal(w.nextDelayMs(), 3_000);
  limited = false;
  status = RoomStatus.Open;
  startTs = 1_300;
  await w.runOnce();
  await new Promise((ok) => setTimeout(ok, 50));
  await w.tick();
  assert.equal(w.nextDelayMs(), 10_000, lines.join("\n"));
  limited = true;
  await w.runOnce();
  assert.equal(w.nextDelayMs(), 20_000);
});

test("a room row whose account is not on chain yet is kept while its create may still land", async () => {
  const ROOM = address("ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk");
  const rpc = {
    getAccountInfo: () => ({
      send: async () => ({ value: { data: [clockData(1_000), "base64"] } }),
    }),
    getMultipleAccounts: () => ({ send: async () => ({ value: [null] }) }),
  } as unknown as Rpc<SolanaRpcApi>;
  const run = async (ageSecs: number) => {
    const updates: string[] = [];
    const sql = (async (strings: TemplateStringsArray) => {
      const q = strings.join("?");
      if (/FROM rooms WHERE closed_at IS NULL/.test(q))
        return [{ room_address: ROOM, set_id: 3, age: ageSecs }];
      if (/UPDATE rooms SET closed_at/.test(q)) updates.push(q);
      return [];
    }) as unknown as Sql;
    const w = createRoomWorker({
      rpc,
      relayer: await generateKeyPairSigner(),
      dataset: sql,
      game: sql,
      tickMs: 10_000,
      log: () => {},
    });
    await w.tick();
    return updates.length;
  };
  assert.equal(await run(2), 0, "a row inserted 2 s ago is not closed");
  assert.equal(await run(119), 0, "still within the grace");
  assert.equal(await run(121), 1, "an old row with no account is closed");
});
