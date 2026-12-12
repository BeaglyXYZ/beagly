import { randomUUID } from "node:crypto";
import { type CallRecord, CoinGeckoClient } from "../coingecko/client.ts";
import type { Sql } from "./db.ts";

export interface Ctx {
  sql: Sql;
  cg: CoinGeckoClient;
  runId: string;
  log: (msg: string) => void;
}

export interface CtxOptions {
  sql: Sql;
  apiKey: string;
  baseUrl: string;
  rpm: number;
  /** Total calls allowed in <schema>.api_calls across all runs. */
  maxCallsTotal: number;
  /** Calls allowed in this process, instead of the total budget (the live worker has its own). */
  maxCallsThisRun?: number;
  concurrency?: number;
  log?: (msg: string) => void;
  fetch?: typeof fetch;
}

export async function callsUsed(sql: Sql): Promise<number> {
  const [r] = await sql`SELECT count(*)::int AS n FROM api_calls`;
  return Number(r?.n ?? 0);
}

// Builds the client for a pipeline run: every attempt is written to api_calls, and the budget
// left for this run is the total budget minus the calls already recorded.
export async function createCtx(o: CtxOptions): Promise<Ctx> {
  const runId = `${new Date().toISOString().slice(0, 19)}-${randomUUID().slice(0, 8)}`;
  const used = await callsUsed(o.sql);
  const sql = o.sql;
  const recorder = async (r: CallRecord) => {
    await sql`
      INSERT INTO api_calls (run_id, task, endpoint, path, status, ms, credits, attempt, error)
      VALUES (${runId}, ${r.task}, ${r.endpoint}, ${r.path}, ${r.status}, ${r.ms}, ${r.credits},
              ${r.attempt}, ${r.error})`;
  };
  const cg = new CoinGeckoClient({
    apiKey: o.apiKey,
    baseUrl: o.baseUrl,
    rpm: o.rpm,
    concurrency: o.concurrency ?? 8,
    maxCalls: o.maxCallsThisRun ?? Math.max(0, o.maxCallsTotal - used),
    recorder,
    ...(o.fetch ? { fetch: o.fetch } : {}),
  });
  return { sql, cg, runId, log: o.log ?? ((m) => console.log(m)) };
}
