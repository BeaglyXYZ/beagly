// The long-running live recorder: `pnpm --filter @beagly/backend live:run`.
// Cadence: one tick every `tickS` seconds (default 60) does the due work; the WebSocket registers
// pools as they are born; with `--source poll` (or after a restart, to cover the downtime) the
// megafilter is polled every `pollMinutes` (default 10) for pools of the last hour(s).
// All state is in Postgres (live_pools.stage / next_due_at, live_state.heartbeat), so stopping
// and starting the worker loses nothing but the WebSocket events missed while it was down.
import { BudgetExceededError } from "../coingecko/client.ts";
import type { Ctx } from "../data/context.ts";
import { registerPool, tick } from "./recorder.ts";
import { LIVE } from "./schedule.ts";
import { openNewTokenStream, pollNewPools } from "./sources.ts";

export interface WorkerOptions {
  source: "ws" | "poll";
  wsUrl: string;
  apiKey: string;
  tickS: number;
  pollMinutes: number;
  maxCallsPerDay: number;
  /** One gap fill and one tick, then exit (for checks). */
  once?: boolean;
  now?: () => number;
}

export async function getState(ctx: Pick<Ctx, "sql">, key: string): Promise<unknown> {
  const [r] = await ctx.sql`SELECT value FROM live_state WHERE key = ${key}`;
  return r?.value ?? null;
}
export async function setState(ctx: Pick<Ctx, "sql">, key: string, value: unknown) {
  await ctx.sql`
    INSERT INTO live_state (key, value) VALUES (${key}, ${ctx.sql.json(value as never)})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
}

/**
 * Hours of megafilter history to poll at start: the time since the last heartbeat, at least 1 h,
 * at most 24 h + lag (an older pool's T0+24h read window has already passed).
 */
export function gapHours(lastHeartbeat: number | null, now: number): number {
  const max = (24 * 3600 + LIVE.lagS) / 3600;
  if (lastHeartbeat === null) return 1;
  return Math.min(max, Math.max(1, Math.ceil((now - lastHeartbeat) / 3600)));
}

export async function runWorker(ctx: Ctx, o: WorkerOptions): Promise<void> {
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  let stopping = false;
  const register = async (p: Parameters<typeof registerPool>[1]) => {
    if (await registerPool(ctx, p, now())) ctx.log(`live: + ${p.pool_address} (${p.event_type})`);
  };
  const poll = async (hours: number) => {
    const pools = await pollNewPools(ctx, now() * 1000, hours);
    for (const p of pools) await register(p);
    await setState(ctx, "last_poll", { at: now(), hours, pools: pools.length });
  };

  const hb = (await getState(ctx, "heartbeat")) as { at?: number } | null;
  await poll(gapHours(hb?.at ?? null, now()));

  const stream =
    o.source === "ws" && !o.once
      ? openNewTokenStream({ url: o.wsUrl, apiKey: o.apiKey, onPool: register, log: ctx.log })
      : null;
  const onSignal = () => {
    stopping = true;
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  let lastPoll = now();
  try {
    while (!stopping) {
      const t = now();
      if (o.source === "poll" && t - lastPoll >= o.pollMinutes * 60) {
        await poll(Math.ceil(o.pollMinutes / 60) + 1);
        lastPoll = t;
      }
      const r = await tick(ctx, { now: t, maxCallsPerDay: o.maxCallsPerDay });
      await setState(ctx, "heartbeat", { at: t, ws: stream?.stats() ?? null });
      if (Object.keys(r.done).length || r.failed || r.skippedForBudget)
        ctx.log(`live tick: ${JSON.stringify(r)}`);
      if (o.once) break;
      await new Promise((res) => setTimeout(res, o.tickS * 1000));
    }
  } catch (e) {
    if (e instanceof BudgetExceededError) ctx.log(`live: ${e.message}`);
    else throw e;
  } finally {
    stream?.stop();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}
