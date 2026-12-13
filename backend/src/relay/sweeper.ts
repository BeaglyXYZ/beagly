import {
  BEAGLY_PROGRAM_ADDRESS,
  getQuickDealDecoder,
  getQuickDealSize,
  QUICK_DEAL_DISCRIMINATOR,
  type QuickDeal,
} from "@beagly/client";
import {
  type Address,
  type Base58EncodedBytes,
  getBase58Decoder,
  type Rpc,
  type SolanaRpcApi,
} from "@solana/kit";
import { Hono } from "hono";
import type { Relayer } from "./relayer.ts";
import { backoffMs, isRpcBusy } from "./rpc.ts";

export interface SweeperDeps {
  rpc: Rpc<SolanaRpcApi>;
  relayer: Pick<Relayer, "settle">;
  /** Pause between scans. A card must be settled well inside the 300 s reveal timeout. */
  intervalMs?: number;
  /** Longest pause after rate-limited (429) scans, so a scan is always tried well inside 300 s. */
  maxBackoffMs?: number;
  maxConcurrent?: number;
  now?: () => number;
  log?: (line: string) => void;
}

export interface SweeperStatus {
  running: boolean;
  /** Unix seconds of the last scan that read the chain, null before the first. */
  lastSweepAt: number | null;
  lastError: string | null;
  /** Predicted, unsettled cards seen by the last scan. */
  outstanding: number;
  /** Age in seconds of the oldest of them (from `predicted_at`), 0 when none. */
  oldestPendingSecs: number;
  settledTotal: number;
  failedTotal: number;
  /** Scans in a row that failed (any error), 0 after a good scan. */
  consecutiveFailures: number;
  /** Seconds since the last scan that read the chain, null before the first. */
  lastGoodScanAgeSecs: number | null;
}

export interface SweepResult {
  found: number;
  settled: number;
  skipped: number;
  failed: number;
}

export interface PendingCard {
  deal: Address;
  cardIndex: number;
  predictedAt: number;
}

/** Cards that are predicted but not settled: the only ones `quick_claim_timeout` can pay. */
export function pendingCards(deals: { address: Address; data: QuickDeal }[]): PendingCard[] {
  const out: PendingCard[] = [];
  for (const { address, data: d } of deals)
    for (let i = 0; i < d.count; i++)
      if ((d.predictedMask >> i) & 1 && !((d.settledMask >> i) & 1))
        out.push({ deal: address, cardIndex: i, predictedAt: Number(d.predictedAt[i] ?? 0) });
  return out.sort((a, b) => a.predictedAt - b.predictedAt);
}

const BACKOFF_MAX_MS = 30_000;
const SCAN_BACKOFF_MAX_MS = 30_000;
/** Health turns 503 once a predicted card has waited this long (reveal timeout is 300 s). */
const MAX_PENDING_SECS = 120;

/**
 * Reads every QuickDeal of the program and settles each predicted, unsettled card through the
 * relayer, whether or not the prediction came through `POST /v1/relay/quick`. Without it a player
 * can predict straight on chain and collect `quick_claim_timeout` on a wrong guess.
 */
export function createSweeper(deps: SweeperDeps) {
  const intervalMs = deps.intervalMs ?? 5_000;
  const maxConcurrent = deps.maxConcurrent ?? 8;
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const log = deps.log ?? ((l: string) => console.log(l));
  const decoder = getQuickDealDecoder();
  const discriminator = getBase58Decoder().decode(QUICK_DEAL_DISCRIMINATOR) as Base58EncodedBytes;
  const inFlight = new Set<string>();
  const backoff = new Map<string, { n: number; nextAt: number }>();
  const maxBackoffMs = deps.maxBackoffMs ?? SCAN_BACKOFF_MAX_MS;
  let busyScans = 0;
  const st: Omit<SweeperStatus, "lastGoodScanAgeSecs"> = {
    running: false,
    lastSweepAt: null,
    lastError: null,
    outstanding: 0,
    oldestPendingSecs: 0,
    settledTotal: 0,
    failedTotal: 0,
    consecutiveFailures: 0,
  };
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function scan() {
    const accounts = await deps.rpc
      .getProgramAccounts(BEAGLY_PROGRAM_ADDRESS, {
        commitment: "confirmed",
        encoding: "base64",
        filters: [
          { dataSize: BigInt(getQuickDealSize()) },
          { memcmp: { offset: 0n, bytes: discriminator, encoding: "base58" } },
        ],
      })
      .send();
    return accounts.map((a) => ({
      address: a.pubkey,
      data: decoder.decode(Buffer.from(a.account.data[0], "base64")),
    }));
  }

  async function settleOne(c: PendingCard, key: string): Promise<keyof SweepResult> {
    try {
      const r = await deps.relayer.settle(c.deal, c.cardIndex);
      backoff.delete(key);
      if (!r) return "skipped";
      st.settledTotal++;
      log(
        `sweeper: settled ${key} leaf ${r.leafIndex} correct=${r.correct} after ${now() - c.predictedAt}s (${r.settleSignature})`,
      );
      return "settled";
    } catch (e) {
      const prev = backoff.get(key)?.n ?? 0;
      const delay = Math.min(BACKOFF_MAX_MS, 2_000 * 2 ** prev);
      backoff.set(key, { n: prev + 1, nextAt: Date.now() + delay });
      st.failedTotal++;
      log(`sweeper: settle ${key} failed (attempt ${prev + 1}): ${(e as Error).message}`);
      return "failed";
    } finally {
      inFlight.delete(key);
    }
  }

  /** One scan; settles what it finds. `wait` awaits those settles (tests, startup). */
  async function sweepOnce({ wait = true } = {}): Promise<SweepResult> {
    const result: SweepResult = { found: 0, settled: 0, skipped: 0, failed: 0 };
    let pending: PendingCard[];
    try {
      pending = pendingCards(await scan());
    } catch (e) {
      st.lastError = `scan: ${(e as Error).message}`;
      st.consecutiveFailures++;
      if (!isRpcBusy(e)) log(`sweeper: ${st.lastError}`);
      else if (++busyScans === 1)
        log(
          `sweeper: RPC rate limited (429), backing off up to ${maxBackoffMs / 1000}s between scans`,
        );
      throw e;
    }
    if (busyScans > 0) log(`sweeper: RPC recovered after ${busyScans} rate-limited scan(s)`);
    busyScans = 0;
    st.consecutiveFailures = 0;
    const t = now();
    st.lastSweepAt = t;
    st.lastError = null;
    st.outstanding = pending.length;
    st.oldestPendingSecs = pending[0] ? t - pending[0].predictedAt : 0;
    result.found = pending.length;
    const keys = new Set(pending.map((c) => `${c.deal}#${c.cardIndex}`));
    for (const k of backoff.keys()) if (!keys.has(k)) backoff.delete(k);
    const launched: Promise<void>[] = [];
    for (const c of pending) {
      const key = `${c.deal}#${c.cardIndex}`;
      if (inFlight.has(key) || inFlight.size >= maxConcurrent) continue;
      if ((backoff.get(key)?.nextAt ?? 0) > Date.now()) continue;
      inFlight.add(key);
      launched.push(
        settleOne(c, key).then((k) => {
          result[k]++;
        }),
      );
    }
    if (pending.length > 0)
      log(`sweeper: ${pending.length} outstanding, oldest ${st.oldestPendingSecs}s`);
    if (wait) await Promise.all(launched);
    return result;
  }

  function start() {
    if (st.running) return;
    st.running = true;
    const tick = async () => {
      await sweepOnce({ wait: false }).catch(() => {});
      if (st.running) timer = setTimeout(tick, nextDelayMs());
    };
    void tick();
  }

  function stop() {
    st.running = false;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  /** Pause before the next scan: the interval, or the 429 backoff. */
  const nextDelayMs = () => backoffMs(intervalMs, busyScans, maxBackoffMs);

  const status = (): SweeperStatus => ({
    ...st,
    lastGoodScanAgeSecs: st.lastSweepAt === null ? null : now() - st.lastSweepAt,
  });

  return { start, stop, sweepOnce, status, nextDelayMs };
}

export type Sweeper = ReturnType<typeof createSweeper>;

/**
 * `GET /v1/health/sweeper`: last scan time, outstanding count, failures in a row and the age of
 * the last good scan (also for the admin API). 503 when the last good scan is older than 60 s
 * (two intervals if that is longer) or a card has waited over 120 s for its settle (scans fine but
 * settles failing), so a monitor can alert well before the 300 s reveal timeout.
 */
export function sweeperApi(sweeper: Pick<Sweeper, "status">, intervalMs: number, now = Date.now) {
  const app = new Hono();
  const staleSecs = Math.max(60, Math.ceil((intervalMs * 2) / 1000));
  app.get("/v1/health/sweeper", (c) => {
    const s = sweeper.status();
    const ok =
      s.lastSweepAt !== null &&
      now() / 1000 - s.lastSweepAt <= staleSecs &&
      s.oldestPendingSecs <= MAX_PENDING_SECS;
    return c.json({ ok, ...s }, ok ? 200 : 503);
  });
  return app;
}
