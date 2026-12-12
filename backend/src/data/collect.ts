// Orchestrates discovery → screening → labelling until each (venue, launch week) reaches its
// target of qualifying cards or its window cap, then enriches qualifying cards (trades, LP
// removes) and rebuilds them. Every step is idempotent, so an interrupted run resumes.
//
// Pass rates differ a lot by month (pilot, 12 Dec 2026: PumpSwap pools from Oct–Nov qualified
// ~75% of the time, from Jun–Aug ~5%: most were single-hour bursts). Per-week caps keep the
// poor weeks represented without letting them eat the call budget.
import { BudgetExceededError } from "../coingecko/client.ts";
import { buildCards } from "./build.ts";
import type { Ctx } from "./context.ts";
import { discover, mondayOf, orderWindows, planWindows } from "./discover.ts";
import { enrichLiquidity, loadLiquidity } from "./liquidity.ts";
import { screen } from "./ohlcv.ts";
import { enrichTrades } from "./trades.ts";

export interface VenuePlan {
  dex: string;
  windowHours: number;
  perWindow: number;
  /** Narrow windows: qualifying cards wanted per launch week, and windows allowed per week. */
  targetPerWeek?: number;
  maxWindowsPerWeek?: number;
  /** Wide windows (sparse venues): fetch every window, up to this many pages each. */
  maxPages?: number;
}

export const DEFAULT_PLAN: VenuePlan[] = [
  { dex: "pumpswap", windowHours: 6, perWindow: 8, targetPerWeek: 45, maxWindowsPerWeek: 16 },
  { dex: "raydium", windowHours: 6, perWindow: 8, targetPerWeek: 25, maxWindowsPerWeek: 10 },
  { dex: "raydium-launchlab", windowHours: 168, perWindow: 20, maxPages: 3 },
  { dex: "meteora-damm-v2", windowHours: 168, perWindow: 20, maxPages: 3 },
  { dex: "meteora-dbc", windowHours: 168, perWindow: 20, maxPages: 3 },
];

export interface CollectOptions {
  plan?: VenuePlan[];
  seed?: string;
  minAgeDays?: number;
  maxAgeDays?: number;
  /** Stop discovering once this many qualifying cards (distinct tokens) exist. */
  target?: number;
  maxRounds?: number;
  enrich?: boolean;
  /** Multiplies targetPerWeek and maxWindowsPerWeek of the busy venues (more cards per week). */
  scale?: number;
  now?: number;
}

async function qualifyingByWeek(ctx: Ctx, dex: string): Promise<Map<string, number>> {
  const rows = await ctx.sql`
    SELECT to_char(launch_week, 'YYYY-MM-DD') AS week, count(DISTINCT base_token)::int AS n
    FROM cards WHERE venue = ${dex} AND qualifies GROUP BY 1`;
  return new Map(rows.map((r) => [r.week as string, r.n as number]));
}

async function windowsByWeek(ctx: Ctx, dex: string, hours: number): Promise<Map<string, number>> {
  const rows = await ctx.sql`
    SELECT window_start FROM discovery_pages
    WHERE dex = ${dex} AND page = 1 AND window_end - window_start = make_interval(hours => ${hours})`;
  const m = new Map<string, number>();
  for (const r of rows) {
    const w = mondayOf(new Date(r.window_start as string).getTime());
    m.set(w, (m.get(w) ?? 0) + 1);
  }
  return m;
}

export async function totalQualifying(ctx: Pick<Ctx, "sql">): Promise<number> {
  const [r] = await ctx.sql`SELECT count(DISTINCT base_token)::int AS n FROM cards WHERE qualifies`;
  return Number(r?.n ?? 0);
}

export async function collect(ctx: Ctx, o: CollectOptions = {}) {
  const scale = o.scale ?? 1;
  const plan = (o.plan ?? DEFAULT_PLAN).map((v) =>
    v.targetPerWeek
      ? {
          ...v,
          targetPerWeek: Math.round(v.targetPerWeek * scale),
          maxWindowsPerWeek: Math.round((v.maxWindowsPerWeek ?? 0) * scale),
        }
      : v,
  );
  const seed = o.seed ?? "beagly-v1";
  const now = o.now ?? Date.now();
  // The answer is the 7-day outcome (R6v1): a token needs T0+7d behind it, plus the card day.
  const minAge = o.minAgeDays ?? 8;
  const maxAge = o.maxAgeDays ?? 180;
  const target = o.target ?? Number.POSITIVE_INFINITY;
  const build = () => buildCards(ctx, { loadLiquidity });
  try {
    // Sparse venues: every wide window, page by page.
    for (const v of plan.filter((p) => p.maxPages)) {
      for (let page = 1; page <= (v.maxPages ?? 1); page++)
        await discover(ctx, {
          dex: v.dex,
          windows: 1000,
          perWindow: v.perWindow,
          seed,
          windowHours: v.windowHours,
          page,
          minAgeDays: minAge,
          maxAgeDays: maxAge,
          now,
        });
    }
    await screen(ctx, { limit: 100_000 });
    await build();
    // Busy venues: rounds of narrow windows in the weeks still under target.
    for (let round = 1; round <= (o.maxRounds ?? 12); round++) {
      if ((await totalQualifying(ctx)) >= target) break;
      let fetched = 0;
      for (const v of plan.filter((p) => p.targetPerWeek)) {
        const weeks = [
          ...new Set(
            orderWindows(planWindows(now, minAge, maxAge, v.windowHours), seed, v.dex).map(
              (w) => w.week,
            ),
          ),
        ].sort();
        const q = await qualifyingByWeek(ctx, v.dex);
        const used = await windowsByWeek(ctx, v.dex, v.windowHours);
        for (const week of weeks) {
          const have = q.get(week) ?? 0;
          const win = used.get(week) ?? 0;
          const left = (v.maxWindowsPerWeek ?? 0) - win;
          if (have >= (v.targetPerWeek ?? 0) || left <= 0) continue;
          // Expected cards per window from this week's history (optimistic when unknown).
          const perWindow = win > 0 ? Math.max(have / win, 0.25) : v.perWindow * 0.7;
          const need = Math.ceil(((v.targetPerWeek ?? 0) - have) / perWindow);
          const n = Math.max(1, Math.min(left, need, 4));
          await discover(ctx, {
            dex: v.dex,
            windows: n,
            perWindow: v.perWindow,
            seed,
            windowHours: v.windowHours,
            weeks: [week],
            minAgeDays: minAge,
            maxAgeDays: maxAge,
            now,
          });
          fetched += n;
        }
      }
      if (fetched === 0) break;
      await screen(ctx, { limit: 100_000 });
      await build();
      ctx.log(`round ${round}: ${await totalQualifying(ctx)} qualifying tokens`);
    }
    if (o.enrich !== false) {
      await enrichTrades(ctx, { limit: 100_000 });
      await enrichLiquidity(ctx, { limit: 100_000, maxPages: 4 });
      await build();
    }
  } catch (e) {
    if (!(e instanceof BudgetExceededError)) throw e;
    ctx.log(`collect: stopped at the call budget (${e.message})`);
    await build();
  }
  const total = await totalQualifying(ctx);
  ctx.log(`collect: ${total} qualifying tokens, ${ctx.cg.callsSent} calls this run`);
  return total;
}
