// Dataset pipeline CLI: `pnpm --filter @beagly/backend data:<step> [--flag value ...]`.
// Settings come from src/env.ts (backend/.env, or BEAGLY_ENV_FILE=/path/to/.env).
import { explainReveal, hints } from "../detective/detective.ts";
import { loadCard, loadHistory } from "../detective/load.ts";
import { formatHints, formatReveal } from "../detective/report.ts";
import { env } from "../env.ts";
import { buildCards } from "./build.ts";
import { collect } from "./collect.ts";
import { type Ctx, createCtx } from "./context.ts";
import { openDb, type Sql } from "./db.ts";
import { discover } from "./discover.ts";
import { horizonReport } from "./horizons.ts";
import { enrichLiquidity, loadLiquidity } from "./liquidity.ts";
import { migrate } from "./migrate.ts";
import { screen } from "./ohlcv.ts";
import { createCardSet, createPlannedSets, type SetKind } from "./sets.ts";
import { loadRows, signalReport } from "./signal.ts";
import { stats } from "./stats.ts";
import { enrichTrades } from "./trades.ts";

export type Flags = Record<string, string>;

export function parseFlags(argv: string[]): Flags {
  const out: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (!a.startsWith("--")) continue;
    const [k, inline] = a.slice(2).split("=", 2) as [string, string | undefined];
    if (inline !== undefined) out[k] = inline;
    else if (argv[i + 1] && !(argv[i + 1] as string).startsWith("--")) out[k] = argv[++i] as string;
    else out[k] = "true";
  }
  return out;
}

type Command = (a: { sql: Sql; flags: Flags; ctx: () => Promise<Ctx> }) => Promise<void>;

const commands: Record<string, Command> = {
  migrate: async ({ sql }) => {
    const applied = await migrate(sql, env.DATASET_SCHEMA);
    console.log(applied.length ? `applied: ${applied.join(", ")}` : "up to date");
  },
  // --dex pumpswap --windows 10 --per-window 10 [--window-hours 6] [--page 1]
  // [--weeks 2026-07-06,2026-07-13] [--seed beagly-v1]
  discover: async ({ flags, ctx }) => {
    const c = await ctx();
    await discover(c, {
      dex: flags.dex ?? "pumpswap",
      windows: Number(flags.windows ?? 10),
      perWindow: Number(flags["per-window"] ?? 10),
      seed: flags.seed ?? "beagly-v1",
      windowHours: Number(flags["window-hours"] ?? 6),
      page: Number(flags.page ?? 1),
      ...(flags.weeks ? { weeks: flags.weeks.split(",") } : {}),
    });
  },
  // --target 1000 [--max-rounds 12] [--scale 1] [--min-age-days 8] [--max-age-days 180]
  // [--no-enrich]: the whole collection, resumable
  collect: async ({ flags, ctx }) => {
    await collect(await ctx(), {
      target: Number(flags.target ?? 1000),
      maxRounds: Number(flags["max-rounds"] ?? 12),
      enrich: flags["no-enrich"] !== "true",
      ...(flags.scale ? { scale: Number(flags.scale) } : {}),
      ...(flags["min-age-days"] ? { minAgeDays: Number(flags["min-age-days"]) } : {}),
      ...(flags["max-age-days"] ? { maxAgeDays: Number(flags["max-age-days"]) } : {}),
      ...(flags.seed ? { seed: flags.seed } : {}),
    });
  },
  // --kind practice|quick|royale --size 200 [--rug-share 0.5] [--rule R6v1] [--seed s]. No API calls.
  // Or --plan practice:600,royale:400,quick:1200: several sets from one per-venue split (preferred).
  sets: async ({ sql, flags }) => {
    if (!env.SALT_MASTER_KEY) throw new Error("SALT_MASTER_KEY is required to build card sets");
    if (flags.plan) {
      const sets = flags.plan.split(",").map((p) => {
        const [kind, size] = p.split(":");
        if (!["practice", "quick", "royale"].includes(kind ?? ""))
          throw new Error(`unknown kind ${kind}`);
        return { kind: kind as SetKind, size: Number(size) };
      });
      await createPlannedSets(
        { sql, log: (m) => console.log(m) },
        {
          sets,
          rugShare: Number(flags["rug-share"] ?? 0.5),
          seed: flags.seed ?? "plan-v1",
          ...(flags.rule ? { ruleVersion: flags.rule } : {}),
          saltKeyHex: env.SALT_MASTER_KEY,
        },
      );
      return;
    }
    const kind = (flags.kind ?? "practice") as SetKind;
    if (!["practice", "quick", "royale"].includes(kind)) throw new Error(`unknown kind ${kind}`);
    await createCardSet(
      { sql, log: (m) => console.log(m) },
      {
        kind,
        size: Number(flags.size ?? 100),
        rugShare: Number(flags["rug-share"] ?? 0.5),
        seed: flags.seed ?? `${kind}-v1`,
        ...(flags.rule ? { ruleVersion: flags.rule } : {}),
        saltKeyHex: env.SALT_MASTER_KEY,
      },
    );
  },
  // [--rule R7v1] [--out file.json]: signal check on qualifying cards. No API calls.
  signal: async ({ sql, flags }) => {
    const { writeFileSync } = await import("node:fs");
    for (const rule of (flags.rule ?? "R7v1,R6v1").split(",")) {
      const r = signalReport(await loadRows(sql, rule), rule);
      console.log(r.md);
      if (flags.out)
        writeFileSync(
          flags.out.replace(/\.json$/, `.${rule}.json`),
          JSON.stringify(r.json, null, 1),
        );
    }
  },
  // --pool <address> [--rule R6v1] [--min-n 30] [--json]: Detective hints for one card, using
  // every OTHER qualifying card as revealed. Dev aid; read-only, no API calls.
  detective: async ({ sql, flags }) => {
    if (!flags.pool || flags.pool === "true") throw new Error("--pool <address> is required");
    const ruleVersion = flags.rule ?? "R6v1";
    const card = await loadCard(sql, flags.pool, ruleVersion);
    if (!card) throw new Error(`no card for pool ${flags.pool}`);
    const history = await loadHistory(sql, ruleVersion, { excludeBaseToken: card.baseToken });
    const o = {
      ruleVersion,
      asOf: Math.floor(Date.now() / 1000),
      ...(flags["min-n"] ? { minN: Number(flags["min-n"]) } : {}),
    };
    const h = hints({ id: card.id, x: card.x }, history, o);
    const r = card.label ? explainReveal({ id: card.id, x: card.x }, card.label, history, o) : null;
    if (flags.json === "true") {
      console.log(JSON.stringify({ pool: card.id, hints: h, reveal: r }, null, 1));
      return;
    }
    console.log(`Card ${card.id}`);
    console.log(formatHints(h));
    console.log("");
    console.log(r ? formatReveal(r) : `no ${ruleVersion} outcome for this card yet`);
  },
  // Horizon study (3–30 days, threshold variants) on qualifying cards. No API calls.
  horizons: async ({ sql }) => {
    console.log(await horizonReport(sql));
  },
  // [--rule R6v1]: calls per task and qualifying cards per venue/label. No API calls.
  stats: async ({ sql, flags }) => {
    const s = await stats(sql, flags.rule ?? "R6v1");
    console.table(s.calls);
    console.table(s.screened);
    console.table(s.byVenue);
  },
  // No API calls: recompute every card and outcome from stored data.
  build: async ({ sql }) => {
    await buildCards({ sql, log: (m) => console.log(m) }, { loadLiquidity });
  },
  // --limit 100: first-24h trades (4 slices x 300) for qualifying cards
  trades: async ({ flags, ctx }) => {
    await enrichTrades(await ctx(), { limit: Number(flags.limit ?? 100) });
  },
  // --limit 100 --max-pages 4: LP removes for qualifying PumpSwap / DAMM v2 cards
  liquidity: async ({ flags, ctx }) => {
    await enrichLiquidity(await ctx(), {
      limit: Number(flags.limit ?? 100),
      maxPages: Number(flags["max-pages"] ?? 4),
    });
  },
  // --limit 200 [--dex pumpswap]
  screen: async ({ flags, ctx }) => {
    await screen(await ctx(), {
      limit: Number(flags.limit ?? 200),
      ...(flags.dex ? { dex: flags.dex } : {}),
    });
  },
};

/** Commands that only read: the connection refuses writes. */
const READ_ONLY = new Set(["detective"]);
const NO_AUTO_MIGRATE = new Set(["migrate", ...READ_ONLY]);

async function main() {
  const [name, ...rest] = process.argv.slice(2);
  const cmd = name ? commands[name] : undefined;
  if (!name || !cmd) {
    console.error(`usage: cli.ts <${Object.keys(commands).join("|")}> [--flags]`);
    process.exit(2);
  }
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required for the dataset pipeline");
  const sql = openDb(env.DATABASE_URL, env.DATASET_SCHEMA, { readOnly: READ_ONLY.has(name) });
  try {
    // `migrate` runs them itself; read-only commands never write (a collection run may be live).
    if (!NO_AUTO_MIGRATE.has(name)) await migrate(sql, env.DATASET_SCHEMA);
    await cmd({
      sql,
      flags: parseFlags(rest),
      ctx: () =>
        createCtx({
          sql,
          apiKey: env.COINGECKO_API_KEY,
          baseUrl: env.COINGECKO_BASE_URL,
          rpm: env.COINGECKO_RPM,
          maxCallsTotal: env.DATA_MAX_CALLS,
        }),
    });
  } finally {
    await sql.end();
  }
}

if (import.meta.main) await main();
