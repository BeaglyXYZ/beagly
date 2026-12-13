import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DealStatus,
  getQuickDealDecoder,
  getQuickDealEncoder,
  type QuickDeal,
} from "@beagly/client";
import {
  type Address,
  address,
  type Rpc,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  SolanaError,
  type SolanaRpcApi,
} from "@solana/kit";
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

const busy = () =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(),
    message: "Too Many Requests",
    statusCode: 429,
  });

function fakeRpc(
  deals: { address: Address; data: QuickDeal }[],
  fail?: Error | (() => Error | null),
) {
  const calls: unknown[] = [];
  const rpc = {
    getProgramAccounts: (...args: unknown[]) => ({
      send: async () => {
        calls.push(args);
        const err = typeof fail === "function" ? fail() : fail;
        if (err) throw err;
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

test("a rate-limited scan backs off exponentially, logs once, and recovers on success", async () => {
  let limited = true;
  const { rpc } = fakeRpc([], () => (limited ? busy() : null));
  const lines: string[] = [];
  let t = 1_000;
  const s = createSweeper({
    rpc,
    relayer: { settle: async () => null },
    intervalMs: 5_000,
    log: (l) => lines.push(l),
    now: () => t,
  });
  assert.equal(s.nextDelayMs(), 5_000);
  const delays: number[] = [];
  for (let i = 0; i < 5; i++) {
    await assert.rejects(s.sweepOnce());
    delays.push(s.nextDelayMs());
  }
  assert.deepEqual(delays, [10_000, 20_000, 30_000, 30_000, 30_000]);
  assert.equal(lines.filter((l) => /rate limited/.test(l)).length, 1);
  assert.equal(s.status().consecutiveFailures, 5);
  limited = false;
  t = 1_100;
  await s.sweepOnce();
  assert.equal(s.nextDelayMs(), 5_000);
  assert.equal(s.status().consecutiveFailures, 0);
  assert.equal(s.status().lastSweepAt, 1_100);
  assert.equal(lines.filter((l) => /recovered/.test(l)).length, 1);
});

test("a scan error that is not a 429 keeps the normal interval", async () => {
  const { rpc } = fakeRpc([], new Error("fetch failed"));
  const s = createSweeper({ rpc, relayer: { settle: async () => null }, log: () => {} });
  await assert.rejects(s.sweepOnce());
  assert.equal(s.nextDelayMs(), 5_000);
  assert.equal(s.status().consecutiveFailures, 1);
});

test("the status reports the age of the last good scan", async () => {
  let t = 1_000;
  let fail = false;
  const { rpc } = fakeRpc([], () => (fail ? busy() : null));
  const s = createSweeper({
    rpc,
    relayer: { settle: async () => null },
    log: () => {},
    now: () => t,
  });
  assert.equal(s.status().lastGoodScanAgeSecs, null);
  await s.sweepOnce();
  fail = true;
  t = 1_042;
  await assert.rejects(s.sweepOnce());
  assert.equal(s.status().lastGoodScanAgeSecs, 42);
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
    consecutiveFailures: 0,
    lastGoodScanAgeSecs: 30,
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

test("GET /v1/health/sweeper is 503 past 60 s at 5 s scans, and allows two intervals at 60 s scans", async () => {
  const status = {
    running: true,
    lastSweepAt: 1_000,
    lastError: "scan: Too Many Requests",
    outstanding: 0,
    oldestPendingSecs: 0,
    settledTotal: 0,
    failedTotal: 0,
    consecutiveFailures: 7,
    lastGoodScanAgeSecs: 61,
  };
  const res = await sweeperApi({ status: () => status }, 5_000, () => 1_061_000).request(
    "/v1/health/sweeper",
  );
  assert.equal(res.status, 503);
  assert.equal(((await res.json()) as { consecutiveFailures: number }).consecutiveFailures, 7);
  const slow = await sweeperApi({ status: () => status }, 60_000, () => 1_100_000).request(
    "/v1/health/sweeper",
  );
  assert.equal(slow.status, 200);
});

test("GET /v1/health/sweeper is 503 when a card waits over 120 s, even with fresh scans", async () => {
  const status = {
    running: true,
    lastSweepAt: 1_000,
    lastError: null,
    outstanding: 1,
    oldestPendingSecs: 121,
    settledTotal: 0,
    failedTotal: 9,
    consecutiveFailures: 0,
    lastGoodScanAgeSecs: 0,
  };
  const late = await sweeperApi({ status: () => status }, 5_000, () => 1_000_000).request(
    "/v1/health/sweeper",
  );
  assert.equal(late.status, 503);
  assert.equal(((await late.json()) as { ok: boolean }).ok, false);
  const onTime = await sweeperApi(
    { status: () => ({ ...status, oldestPendingSecs: 120 }) },
    5_000,
    () => 1_000_000,
  ).request("/v1/health/sweeper");
  assert.equal(onTime.status, 200);
});
