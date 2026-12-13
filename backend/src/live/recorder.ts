// Live recorder: registers new pools, then does each pool's due work (src/live/schedule.ts).
// Every step is idempotent: rows are inserted with ON CONFLICT DO NOTHING and every stage change is
// guarded by the stage it moves from, so a re-run or a restart never records a pool twice.
import type { TransactionSql } from "postgres";
import { BudgetExceededError, CoinGeckoError } from "../coingecko/client.ts";
import type { Ctx } from "../data/context.ts";
import { mondayOf } from "../data/discover.ts";
import { type At24h, type At24hSource, qualifies, type TradeFeatures } from "../data/features.ts";
import { OHLCV_HOUR, TOKEN_INFO } from "../data/ohlcv.ts";
import { applyRule, type Candle, R6_V1, type Rule } from "../data/rules.ts";
import { fetchTrades24h } from "../data/trades.ts";
import {
  cardDueAt,
  LIVE,
  nextAction,
  nextDueAt,
  type PoolState,
  prioritize,
  type Stage,
  settledStage,
} from "./schedule.ts";
import {
  buildAt24h,
  buildLiveCard,
  ignoreReason,
  mayQualify,
  type PoolInfo,
  type PoolInfoBody,
  poolInfoFields,
  type TokenInfoBody,
  type TopHoldersBody,
  tokenInfoFields,
  topHoldersSummary,
} from "./snapshot.ts";
import type { NewPool } from "./sources.ts";

export const POOL_INFO = "/onchain/networks/solana/pools/{pool}";
export const TOP_HOLDERS = "/onchain/networks/solana/tokens/{token}/top_holders";
const H = 3600;
const D = 24 * H;
const secs = (d: Date) => Math.floor(d.getTime() / 1000);

/** Upper bound of calls per action, checked against the daily budget before starting it. */
export const ACTION_COST = { snapshot24h: 4, card: 5, settle: 1 } as const;

export interface LivePoolRow extends PoolState {
  pool_address: string;
  token_address: string;
  token_name: string | null;
  token_symbol: string | null;
  dex: string | null;
  from_pool: string | null;
}

// ---- registration
/**
 * Stores a newly seen pool. Pools whose T0+24h window has already passed are not stored (they
 * could only end as `missed`). Returns true when the pool is new.
 */
export async function registerPool(ctx: Pick<Ctx, "sql">, p: NewPool, now: number) {
  if (now > p.t0 + D + LIVE.lagS) return false;
  const due = nextDueAt({ t0: p.t0, stage: "waiting_24h", attempts: 0, retryAt: null });
  const rows = await ctx.sql`
    INSERT INTO live_pools (pool_address, token_address, token_name, token_symbol, dex, t0, origin,
      event_type, from_pool, source_endpoint, received_at, next_due_at)
    VALUES (${p.pool_address}, ${p.token_address}, ${p.token_name}, ${p.token_symbol}, ${p.dex},
      ${p.t0}, ${p.origin}, ${p.event_type}, ${p.from_pool}, ${p.source_endpoint},
      ${new Date(now * 1000)}, ${due})
    ON CONFLICT (pool_address) DO NOTHING
    RETURNING pool_address`;
  return rows.length > 0;
}

// ---- stage bookkeeping
type Tx = Ctx["sql"] | TransactionSql;

async function moveStage(
  sql: Tx,
  pool: string,
  t0: number,
  from: Stage,
  to: Stage,
  reason: string | null = null,
) {
  const due = nextDueAt({ t0, stage: to, attempts: 0, retryAt: null });
  const r = await sql`
    UPDATE live_pools SET stage = ${to}, stage_reason = ${reason}, attempts = 0,
      next_due_at = ${due}, last_error = NULL, updated_at = now()
    WHERE pool_address = ${pool} AND stage = ${from}`;
  return r.count > 0;
}

async function recordFailure(sql: Tx, p: LivePoolRow, now: number, err: string) {
  const retryAt = now + LIVE.retryS;
  const due = nextDueAt({ ...p, attempts: p.attempts + 1, retryAt });
  await sql`
    UPDATE live_pools SET attempts = attempts + 1, next_due_at = ${due}, last_error = ${err},
      updated_at = now()
    WHERE pool_address = ${p.pool_address} AND stage = ${p.stage}`;
}

// ---- API reads
async function ohlcv(ctx: Ctx, pool: string, before: number, limit: number) {
  const r = await ctx.cg.request<{ data?: { attributes?: { ohlcv_list?: Candle[] } } }>({
    task: "live_ohlcv",
    endpoint: OHLCV_HOUR,
    params: { pool },
    query: { before_timestamp: before, limit, currency: "usd" },
  });
  if (!r.ok) throw new CoinGeckoError(r.status, r.path, r.errorText ?? "");
  const list = (r.data?.data?.attributes?.ohlcv_list ?? [])
    .filter((c) => Array.isArray(c) && c.length >= 6 && c.every((x) => Number.isFinite(x)))
    .sort((a, b) => a[0] - b[0]);
  return { series: list, path: r.path, fetchedAt: r.fetchedAt };
}

// ---- T0+24h snapshot
export type StepResult =
  | "recorded_24h"
  | "carded"
  | "settled"
  | "ignored"
  | "not_qualifying"
  | "rescheduled";

export async function snapshot24h(ctx: Ctx, p: LivePoolRow): Promise<StepResult> {
  const pool = p.pool_address;
  // WebSocket events carry no DEX: read the pool once (T0 is then the pool's own pool_created_at).
  let info: PoolInfo | null = null;
  if (!p.dex) {
    const r = await ctx.cg.request<PoolInfoBody>({
      task: "live_pool_info",
      endpoint: POOL_INFO,
      params: { pool },
    });
    if (!r.ok) throw new CoinGeckoError(r.status, r.path, r.errorText ?? "");
    info = poolInfoFields(r.data);
    if (!info) throw new Error("pool info without attributes");
    if (info.pool_created_at !== null && Math.abs(info.pool_created_at - p.t0) > 120) {
      // The event time is not the pool's creation time: move the whole schedule.
      const t0 = info.pool_created_at;
      const due = nextDueAt({ t0, stage: "waiting_24h", attempts: 0, retryAt: null });
      await ctx.sql`
        UPDATE live_pools SET t0 = ${t0}, dex = ${info.dex}, next_due_at = ${due}, updated_at = now()
        WHERE pool_address = ${pool} AND stage = 'waiting_24h'`;
      return "rescheduled";
    }
    const why = ignoreReason(info, p.token_address);
    await ctx.sql`UPDATE live_pools SET dex = ${info.dex} WHERE pool_address = ${pool}`;
    if (why) {
      await moveStage(ctx.sql, pool, p.t0, "waiting_24h", "ignored", why);
      return "ignored";
    }
  }
  const pre = await ohlcv(ctx, pool, p.t0 + D + H, 48);
  const check = mayQualify(pre.series, p.t0);
  if (!check.ok) {
    await ctx.sql.begin(async (tx) => {
      await tx`
        INSERT INTO live_snapshots (pool_address, t0, at24h, at24h_sources, pool_info, precheck,
          recorded_at)
        VALUES (${pool}, ${p.t0}, ${tx.json({} as never)}, ${tx.json([] as never)},
          ${info ? tx.json(info as never) : null},
          ${tx.json({ ...check, endpoint: pre.path, fetched_at: pre.fetchedAt.toISOString() } as never)},
          ${new Date()})
        ON CONFLICT (pool_address) DO NOTHING`;
      await moveStage(tx, pool, p.t0, "waiting_24h", "not_qualifying", "pre-check at T0+24h");
    });
    return "not_qualifying";
  }
  const [ti, th] = await Promise.all([
    ctx.cg.request<TokenInfoBody>({
      task: "live_token_info",
      endpoint: TOKEN_INFO,
      params: { token: p.token_address },
    }),
    ctx.cg.request<TopHoldersBody>({
      task: "live_top_holders",
      endpoint: TOP_HOLDERS,
      params: { token: p.token_address },
      query: { holders: 40 },
    }),
  ]);
  const { at24h, sources } = buildAt24h(
    p.t0,
    LIVE.lagS,
    ti.ok ? { body: ti.data, endpoint: ti.path, fetchedAt: secs(ti.fetchedAt) } : null,
    th.ok ? { body: th.data, endpoint: th.path, fetchedAt: secs(th.fetchedAt) } : null,
  );
  await ctx.sql.begin(async (tx) => {
    await tx`
      INSERT INTO live_snapshots (pool_address, t0, at24h, at24h_sources, token_info, top_holders,
        pool_info, precheck, recorded_at)
      VALUES (${pool}, ${p.t0}, ${tx.json(at24h as never)}, ${tx.json(sources as never)},
        ${ti.ok ? tx.json({ ...tokenInfoFields(ti.data), status: ti.status, endpoint: ti.path, fetched_at: ti.fetchedAt.toISOString() } as never) : tx.json({ status: ti.status, endpoint: ti.path } as never)},
        ${th.ok ? tx.json({ ...topHoldersSummary(th.data), status: th.status, endpoint: th.path, fetched_at: th.fetchedAt.toISOString() } as never) : tx.json({ status: th.status, endpoint: th.path } as never)},
        ${info ? tx.json(info as never) : null},
        ${tx.json({ ...check, endpoint: pre.path, fetched_at: pre.fetchedAt.toISOString() } as never)},
        ${new Date()})
      ON CONFLICT (pool_address) DO NOTHING`;
    await moveStage(tx, pool, p.t0, "waiting_24h", "recorded_24h");
  });
  return "recorded_24h";
}

// ---- the card (after the last card candle closed)
export async function buildCardStep(ctx: Ctx, p: LivePoolRow): Promise<StepResult> {
  const pool = p.pool_address;
  const [snap] = await ctx.sql`
    SELECT at24h, at24h_sources, pool_info FROM live_snapshots WHERE pool_address = ${pool}`;
  if (!snap) throw new Error("no T0+24h snapshot");
  const { series, path, fetchedAt } = await ohlcv(ctx, pool, cardDueAt(p.t0), 48);
  let [tr] = await ctx.sql`
    SELECT features, source_endpoint, fetched_at FROM trades_24h_features WHERE pool_address = ${pool}`;
  if (!tr) {
    await fetchTrades24h(ctx, pool, p.t0, "live_trades");
    [tr] = await ctx.sql`
      SELECT features, source_endpoint, fetched_at FROM trades_24h_features
      WHERE pool_address = ${pool}`;
  }
  const trades = (tr?.features ?? null) as TradeFeatures | null;
  const poolInfo = (snap.pool_info ?? null) as PoolInfo | null;
  const built = buildLiveCard({
    venue: p.dex as string,
    series,
    t0: p.t0,
    trades,
    at24h: snap.at24h as At24h,
    at24hSources: snap.at24h_sources as At24hSource[],
    lagS: LIVE.lagS,
    leak: {
      strings: [
        pool,
        p.token_address,
        p.token_name,
        p.token_symbol,
        p.from_pool,
        poolInfo?.name,
        poolInfo?.quote_token,
      ].filter((x): x is string => typeof x === "string" && x.length > 0),
      numbers: [poolInfo?.reserve_in_usd, poolInfo?.fdv_usd].filter(
        (x): x is number => typeof x === "number",
      ),
    },
  });
  if (!built) {
    await moveStage(ctx.sql, pool, p.t0, "recorded_24h", "not_qualifying", "no card price");
    return "not_qualifying";
  }
  const q = qualifies(built.card);
  const sources = [
    { part: "price,volume,chart", endpoint: path, fetched_at: fetchedAt.toISOString() },
    ...(trades
      ? [{ part: "trades", endpoint: tr?.source_endpoint, fetched_at: tr?.fetched_at }]
      : []),
    ...(snap.at24h_sources as At24hSource[]).map((s) => ({
      part: s.part,
      endpoint: s.endpoint,
      fetched_at: new Date(s.fetched_at * 1000).toISOString(),
      as_of: s.as_of === null ? null : new Date(s.as_of * 1000).toISOString(),
    })),
  ];
  await ctx.sql.begin(async (tx) => {
    await tx`
      INSERT INTO live_cards (pool_address, qualifies, p0, features, snapshot_json, snapshot_sha256,
        sources, built_at)
      VALUES (${pool}, ${q}, ${built.p0}, ${tx.json(built.card as never)}, ${built.snapshot},
        ${built.sha256}, ${tx.json(sources as never)}, ${new Date()})
      ON CONFLICT (pool_address) DO NOTHING`;
    await moveStage(
      tx,
      pool,
      p.t0,
      "recorded_24h",
      q ? "carded" : "not_qualifying",
      q ? null : "below the qualifying filter",
    );
  });
  return q ? "carded" : "not_qualifying";
}

// ---- settle
export async function settleStep(ctx: Ctx, p: LivePoolRow, rule: Rule, now: number) {
  const pool = p.pool_address;
  const end = p.t0 + rule.horizonDays * D;
  const limit = Math.min(1000, rule.horizonDays * 24 + 48);
  const { series, path, fetchedAt } = await ohlcv(ctx, pool, end + H, limit);
  const out = applyRule(rule, series, p.t0, now);
  if (!out) throw new Error(`no ${rule.version} outcome from ${series.length} candles`);
  const kept = series.filter((c) => c[0] >= Math.floor(p.t0 / H) * H && c[0] < end);
  const from: Stage = rule.version === R6_V1.version ? "carded" : "settled_7d";
  const computedAt = new Date();
  await ctx.sql.begin(async (tx) => {
    await tx`
      INSERT INTO live_outcomes (pool_address, rule_version, rule_code, horizon_days, label, p0,
        p_end, ratio, daily_volumes, price_hit, volume_hit, horizon_ts, series, source_endpoint,
        source_fetched_at, computed_at)
      VALUES (${pool}, ${rule.version}, ${rule.code}, ${rule.horizonDays}, ${out.label}, ${out.p0},
        ${out.pEnd}, ${out.ratio}, ${tx.json(out.dailyVolumes)}, ${out.priceHit}, ${out.volumeHit},
        ${out.horizonTs}, ${tx.json(kept as never)}, ${path}, ${fetchedAt}, ${computedAt})
      ON CONFLICT (pool_address, rule_version) DO NOTHING`;
    // Promote: the card joins `cards` (origin 'live') at the answer's settle, so card sets and the
    // Detective use it like any other card. A card in a set is never touched again.
    if (rule.version === R6_V1.version)
      await tx`
        INSERT INTO cards (pool_address, base_token, venue, t0, launch_week, qualifies,
          volume_24h_usd, active_hours, has_trades, has_liquidity, features, snapshot_json,
          snapshot_sha256, sources, computed_at, origin)
        SELECT c.pool_address, ${p.token_address}, ${p.dex}, ${p.t0}, ${mondayOf(p.t0 * 1000)},
          c.qualifies, (c.features->'volume'->>'volume_usd')::double precision,
          (c.features->'volume'->>'active_hours')::int, c.features->'trades' <> 'null'::jsonb,
          false, c.features, c.snapshot_json, c.snapshot_sha256, c.sources, ${computedAt}, 'live'
        FROM live_cards c WHERE c.pool_address = ${pool} AND c.qualifies
        ON CONFLICT (pool_address) DO NOTHING`;
    await tx`
      INSERT INTO outcomes (pool_address, rule_version, rule_code, horizon_days, label, p0, p_end,
        ratio, daily_volumes, price_hit, volume_hit, horizon_ts, source_endpoint, source_fetched_at,
        computed_at)
      SELECT ${pool}, ${rule.version}, ${rule.code}, ${rule.horizonDays}, ${out.label}, ${out.p0},
        ${out.pEnd}, ${out.ratio}, ${tx.json(out.dailyVolumes)}, ${out.priceHit}, ${out.volumeHit},
        ${out.horizonTs}, ${path}, ${fetchedAt}, ${computedAt}
      WHERE EXISTS (SELECT 1 FROM cards WHERE pool_address = ${pool} AND origin = 'live')
      ON CONFLICT (pool_address, rule_version) DO NOTHING`;
    await moveStage(tx, pool, p.t0, from, settledStage(rule));
  });
  return "settled" as const;
}

// ---- one tick
/** Calls with a live_* task in the last 24 h (the recorder's own daily budget). */
export async function liveCallsLastDay(ctx: Pick<Ctx, "sql">, now: number): Promise<number> {
  const [r] = await ctx.sql`
    SELECT count(*)::int AS n FROM api_calls
    WHERE task LIKE 'live%' AND created_at > ${new Date((now - D) * 1000)}`;
  return Number(r?.n ?? 0);
}

export interface TickResult {
  done: Record<string, number>;
  failed: number;
  skippedForBudget: number;
}

const rowOf = (r: Record<string, unknown>): LivePoolRow => ({
  pool_address: r.pool_address as string,
  token_address: r.token_address as string,
  token_name: (r.token_name as string | null) ?? null,
  token_symbol: (r.token_symbol as string | null) ?? null,
  dex: (r.dex as string | null) ?? null,
  from_pool: (r.from_pool as string | null) ?? null,
  t0: Number(r.t0),
  stage: r.stage as Stage,
  attempts: Number(r.attempts),
  // Due time already includes any retry; a retry is pending when it is later than the stage's due.
  retryAt: r.next_due_at === null ? null : Number(r.next_due_at),
});

/**
 * Does the work that is due at `now`, T0+24h reads first. Stops early when the daily budget would
 * be exceeded. Returns what was done.
 */
export async function tick(
  ctx: Ctx,
  o: { now: number; limit?: number; maxCallsPerDay?: number },
): Promise<TickResult> {
  const rows = await ctx.sql`
    SELECT * FROM live_pools WHERE next_due_at IS NOT NULL AND next_due_at <= ${o.now}
    ORDER BY CASE stage WHEN 'recorded_24h' THEN 0 WHEN 'carded' THEN 1 WHEN 'settled_7d' THEN 1
      WHEN 'waiting_24h' THEN 2 ELSE 3 END, next_due_at
    LIMIT ${o.limit ?? 200}`;
  const res: TickResult = { done: {}, failed: 0, skippedForBudget: 0 };
  const bump = (k: string) => {
    res.done[k] = (res.done[k] ?? 0) + 1;
  };
  let used = await liveCallsLastDay(ctx, o.now);
  const cap = o.maxCallsPerDay ?? Number.POSITIVE_INFINITY;
  for (const p of prioritize(rows.map(rowOf), o.now)) {
    const a = nextAction(p, o.now);
    if (a.kind === "missed") {
      await moveStage(ctx.sql, p.pool_address, p.t0, p.stage, "missed", "T0+24h window passed");
      bump("missed");
      continue;
    }
    if (a.kind === "give_up") {
      await moveStage(ctx.sql, p.pool_address, p.t0, p.stage, "failed", `gave up at ${p.stage}`);
      bump("failed_final");
      continue;
    }
    if (a.kind === "wait" || a.kind === "done") continue;
    const cost = ACTION_COST[a.kind];
    if (used + cost > cap) {
      res.skippedForBudget++;
      continue;
    }
    const before = ctx.cg.callsSent;
    try {
      const r =
        a.kind === "snapshot24h"
          ? await snapshot24h(ctx, p)
          : a.kind === "card"
            ? await buildCardStep(ctx, p)
            : await settleStep(ctx, p, a.rule, o.now);
      bump(a.kind === "settle" ? `settled_${a.rule.version}` : r);
    } catch (e) {
      if (e instanceof BudgetExceededError) throw e;
      res.failed++;
      await recordFailure(ctx.sql, p, o.now, (e as Error).message.slice(0, 300));
      ctx.log(`live: ${p.pool_address} ${a.kind} failed (${(e as Error).message})`);
    }
    used += ctx.cg.callsSent - before;
  }
  return res;
}

// ---- reads for the card API (Dimas) and the status command
/**
 * Live cards for play: features only (leak-checked), with "waiting_for_result" until the R6v1
 * settle. pool_address is the internal id and must not be served before the reveal.
 */
export async function loadLiveCards(ctx: Pick<Ctx, "sql">) {
  const rows = await ctx.sql`
    SELECT c.pool_address, c.features, c.snapshot_sha256, o.label
    FROM live_cards c JOIN live_pools p USING (pool_address)
    LEFT JOIN live_outcomes o ON o.pool_address = c.pool_address AND o.rule_version = ${R6_V1.version}
    WHERE c.qualifies ORDER BY p.t0`;
  return rows.map((r) => ({
    pool_address: r.pool_address as string,
    status: r.label ? ("settled" as const) : ("waiting_for_result" as const),
    features: r.features,
    snapshot_sha256: r.snapshot_sha256 as string,
  }));
}

export async function liveStatus(ctx: Pick<Ctx, "sql">) {
  return ctx.sql`SELECT stage, count(*)::int AS n FROM live_pools GROUP BY 1 ORDER BY 1`;
}
