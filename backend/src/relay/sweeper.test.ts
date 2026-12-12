import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DealStatus,
  getQuickDealDecoder,
  getQuickDealEncoder,
  type QuickDeal,
} from "@beagly/client";
import { type Address, address, type Rpc, type SolanaRpcApi } from "@solana/kit";
import { createSweeper, pendingCards, sweeperApi } from "./sweeper.ts";

const A = address("11111111111111111111111111111111");
const D1 = address("96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm");
const D2 = address("ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk");

function deal(o: Partial<QuickDeal>): QuickDeal {
  const bytes = getQuickDealEncoder().encode({
    version: 1,
    playerAccount: A,
    cardSet: A,
    seq: 0n,
    drawId: 0n,
    stake: 1_000_000n,
    seedSlot: 0n,
    expiresAt: 0n,
    status: DealStatus.Dealt,
    count: 5,
    cards: [10, 11, 12, 13, 14],
    sides: new Uint8Array(5),
    payouts: [0n, 0n, 0n, 0n, 0n],
    predictedAt: [100n, 50n, 0n, 0n, 0n],
    predictedMask: 0,
    settledMask: 0,
    rentPayer: A,
    bump: 255,
    ...o,
  });
  return getQuickDealDecoder().decode(bytes);
}

function fakeRpc(deals: { address: Address; data: QuickDeal }[], fail?: Error) {
  const calls: unknown[] = [];
  const rpc = {
    getProgramAccounts: (...args: unknown[]) => ({
      send: async () => {
        calls.push(args);
        if (fail) throw fail;
        return deals.map((d) => ({
          pubkey: d.address,
          account: {
            data: [Buffer.from(getQuickDealEncoder().encode(d.data)).toString("base64"), "base64"],
          },
        }));
      },
    }),
  } as unknown as Rpc<SolanaRpcApi>;
  return { rpc, calls };
}

test("pendingCards keeps predicted, unsettled cards, oldest first", () => {
  const cards = pendingCards([
    { address: D1, data: deal({ predictedMask: 0b011, settledMask: 0b001 }) },
    { address: D2, data: deal({ count: 2, predictedMask: 0b111, settledMask: 0 }) },
  ]);
  assert.deepEqual(
    cards.map((c) => `${c.deal}#${c.cardIndex}`),
    [`${D1}#1`, `${D2}#1`, `${D2}#0`],
  );
});

test("the scan asks for QuickDeal accounts only (size and discriminator)", async () => {
  const { rpc, calls } = fakeRpc([]);
  await createSweeper({ rpc, relayer: { settle: async () => null }, log: () => {} }).sweepOnce();
  const [, cfg] = calls[0] as [Address, { filters: Record<string, unknown>[] }];
  assert.deepEqual(cfg.filters[0], { dataSize: 255n });
  assert.deepEqual(Object.keys(cfg.filters[1] ?? {}), ["memcmp"]);
});

test("a failed settle backs off instead of paying fees in a loop", async () => {
  const { rpc } = fakeRpc([{ address: D1, data: deal({ predictedMask: 1 }) }]);
  let tries = 0;
  const s = createSweeper({
    rpc,
    relayer: {
      settle: async () => {
        tries++;
        throw new Error("simulation_failed");
      },
    },
    log: () => {},
    now: () => 160,
  });
  assert.deepEqual(await s.sweepOnce(), { found: 1, settled: 0, skipped: 0, failed: 1 });
  assert.deepEqual(await s.sweepOnce(), { found: 1, settled: 0, skipped: 0, failed: 0 });
  assert.equal(tries, 1);
  const st = s.status();
  assert.equal(st.outstanding, 1);
  assert.equal(st.oldestPendingSecs, 60);
  assert.equal(st.failedTotal, 1);
});

test("a card already being settled is not sent twice by overlapping sweeps", async () => {
  const { rpc } = fakeRpc([{ address: D1, data: deal({ predictedMask: 1 }) }]);
  let tries = 0;
  let release = () => {};
  const s = createSweeper({
    rpc,
    relayer: {
      settle: () => {
        tries++;
        return new Promise((ok) => {
          release = () => ok(null);
        });
      },
    },
    log: () => {},
  });
  const first = s.sweepOnce();
  await new Promise((ok) => setTimeout(ok, 10));
  await s.sweepOnce();
  release();
  await first;
  assert.equal(tries, 1);
});

test("a failed scan is reported in the status", async () => {
  const { rpc } = fakeRpc([], new Error("429 Too Many Requests"));
  const s = createSweeper({ rpc, relayer: { settle: async () => null }, log: () => {} });
  await assert.rejects(s.sweepOnce());
  assert.match(s.status().lastError ?? "", /429/);
  assert.equal(s.status().lastSweepAt, null);
});

test("GET /v1/health/sweeper is 200 after a fresh scan and 503 when it goes stale", async () => {
  const status = {
    running: true,
    lastSweepAt: 1_000,
    lastError: null,
    outstanding: 2,
    oldestPendingSecs: 7,
    settledTotal: 3,
    failedTotal: 0,
  };
  const fresh = await sweeperApi({ status: () => status }, 5000, () => 1_030_000).request(
    "/v1/health/sweeper",
  );
  assert.equal(fresh.status, 200);
  assert.deepEqual(await fresh.json(), { ok: true, ...status });
  const stale = await sweeperApi({ status: () => status }, 5000, () => 1_100_000).request(
    "/v1/health/sweeper",
  );
  assert.equal(stale.status, 503);
});
