// Live recorder CLI.
//   pnpm --filter @beagly/backend live:run [--source ws|poll] [--tick 60] [--poll-minutes 10]
//     [--max-calls-day 3000] [--schema dataset] [--once]
//   pnpm --filter @beagly/backend live:status [--schema dataset]
// Settings come from src/env.ts (backend/.env, or BEAGLY_ENV_FILE=/path/to/.env).

import { parseFlags } from "../data/cli.ts";
import { createCtx } from "../data/context.ts";
import { openDb } from "../data/db.ts";
import { migrate } from "../data/migrate.ts";
import { env } from "../env.ts";
import { liveStatus } from "./recorder.ts";
import { runWorker } from "./worker.ts";

async function main() {
  const [name, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  if (name !== "run" && name !== "status") {
    console.error("usage: cli.ts <run|status> [--flags]");
    process.exit(2);
  }
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required for the live recorder");
  const schema = flags.schema ?? env.DATASET_SCHEMA;
  const sql = openDb(env.DATABASE_URL, schema, { readOnly: name === "status" });
  try {
    if (name === "status") {
      console.table(await liveStatus({ sql }));
      return;
    }
    await migrate(sql, schema);
    const maxCallsPerDay = Number(flags["max-calls-day"] ?? 3000);
    const ctx = await createCtx({
      sql,
      apiKey: env.COINGECKO_API_KEY,
      baseUrl: env.COINGECKO_BASE_URL,
      rpm: Math.min(env.COINGECKO_RPM, 60),
      concurrency: 2,
      maxCallsTotal: env.DATA_MAX_CALLS,
      // The daily budget is enforced per action in tick(); this is a hard stop per process.
      maxCallsThisRun: maxCallsPerDay * 31,
    });
    const source = flags.source === "poll" ? "poll" : "ws";
    console.log(`live recorder: schema ${schema}, source ${source}, ${maxCallsPerDay} calls/day`);
    await runWorker(ctx, {
      source,
      wsUrl: env.COINGECKO_WS_URL,
      apiKey: env.COINGECKO_API_KEY,
      tickS: Number(flags.tick ?? 60),
      pollMinutes: Number(flags["poll-minutes"] ?? 10),
      maxCallsPerDay,
      once: flags.once === "true",
    });
  } finally {
    await sql.end();
  }
}

if (import.meta.main) await main();
