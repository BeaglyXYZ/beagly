// Card supply and runway, read-only: `pnpm --filter @beagly/backend data:inventory [--since ISO] [--rule R6v1]`.
//
// For every published card set: leaf count (Postgres) against the devnet `CardSet` account
// (leaf_count, used_count, draw_nonce, published_at), what is left, and how many days that lasts
// at the rate seen so far. Then the spare supply for a future set: qualifying, labelled cards whose
// pool and token are in no set yet, and the live recorder's cards (settled vs waiting).
//
// Human table on stderr, one JSON object on stdout. Exit 0, or 2 when anything is WARN (cron).
// Nothing here writes: the Postgres connection and transaction are read-only, the RPC calls are
// `getAccountInfo`. Settings come from process.env directly (no CoinGecko key is needed):
// DATABASE_URL, BEAGLY_DB_SCHEMA (or DATASET_SCHEMA), BEAGLY_RPC, BEAGLY_PROGRAM_ID, DAILY_SET_ID.
import { CARD_SET_DISCRIMINATOR, findCardSetPda } from "@beagly/client";
import { type Address, address } from "@solana/kit";
import { challengeStart, DAY_MS, type PracticeSet } from "../actions/source.ts";
import { openDb, type Sql } from "./db.ts";

// ---------- pure parts (unit tested) ----------

/** Fixed offsets in `CardSet` account data (discriminator included), see the Codama decoder. */
export const CARD_SET_OFFSETS = {
  setId: 9, // u32
  kind: 13, // u8 enum: 0 Practice, 1 Quick, 2 Royale
  leafCount: 46, // u32
  publishedAt: 95, // i64
  drawNonce: 103, // u64
  usedCount: 111, // u32
} as const;
const MIN_LEN = CARD_SET_OFFSETS.usedCount + 4;
const KIND_NAMES = ["practice", "quick", "royale"] as const;

export interface OnchainCounters {
  setId: number;
  kind: string;
  leafCount: number;
  usedCount: number;
  drawNonce: bigint;
  /** unix seconds */
  publishedAt: number;
}

/** Decodes the fields the inventory needs from raw `CardSet` bytes; throws on a foreign account. */
export function decodeCardSetCounters(data: Uint8Array): OnchainCounters {
  if (data.length < MIN_LEN) throw new Error(`CardSet data too short: ${data.length} bytes`);
  for (let i = 0; i < 8; i++)
    if (data[i] !== CARD_SET_DISCRIMINATOR[i]) throw new Error("not a CardSet account");
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const o = CARD_SET_OFFSETS;
  const kind = v.getUint8(o.kind);
  return {
    setId: v.getUint32(o.setId, true),
    kind: KIND_NAMES[kind] ?? `unknown(${kind})`,
    leafCount: v.getUint32(o.leafCount, true),
    usedCount: v.getUint32(o.usedCount, true),
    drawNonce: v.getBigUint64(o.drawNonce, true),
    publishedAt: Number(v.getBigInt64(o.publishedAt, true)),
  };
}

/** Cards a 50:50 set could hold from the spare supply. */
export const fiftyFiftyCapacity = (rug: number, run: number) => 2 * Math.min(rug, run);

export const WARN_REMAINING_SHARE = 0.2;
export const WARN_DAYS_LEFT = 3;

export interface Runway {
  remaining: number;
  /** Days from the window start to now. */
  elapsedDays: number;
  usedPerDay: number;
  /** null when nothing was used yet (no rate to extrapolate). */
  daysLeft: number | null;
  warn: string[];
}

/**
 * `used` is the cumulative onchain counter, so the window starts at the later of `sinceMs` and the
 * publish time: a `--since` after the publish attributes all use to the window (overstates the
 * rate, which errs toward warning early).
 */
export function runway(o: {
  leafCount: number;
  used: number;
  publishedAtMs: number;
  sinceMs: number;
  nowMs: number;
}): Runway {
  const remaining = Math.max(0, o.leafCount - o.used);
  const start = Math.max(o.sinceMs, o.publishedAtMs);
  const elapsedDays = Math.max(0, (o.nowMs - start) / DAY_MS);
  const usedPerDay = elapsedDays > 0 ? o.used / elapsedDays : 0;
  const daysLeft = usedPerDay > 0 ? remaining / usedPerDay : null;
  return {
    remaining,
    elapsedDays,
    usedPerDay,
    daysLeft,
    warn: warnings(o.leafCount, remaining, daysLeft),
  };
}

export function warnings(leafCount: number, remaining: number, daysLeft: number | null): string[] {
  const w: string[] = [];
  if (remaining < WARN_REMAINING_SHARE * leafCount)
    w.push(`remaining ${remaining} < ${WARN_REMAINING_SHARE * 100}% of ${leafCount}`);
  if (daysLeft !== null && daysLeft < WARN_DAYS_LEFT)
    w.push(`${daysLeft.toFixed(1)} days left < ${WARN_DAYS_LEFT}`);
  return w;
}

export interface DailyRunway {
  firstDay: string;
  lastDay: string;
  /** Days whose card has been served, today included. */
  daysPlayed: number;
  /** Days still to come after today. */
  daysRemaining: number;
  warn: string[];
}

/** Same day → leaf mapping as `src/actions/source.ts`: day 0 is the UTC day after the publish. */
export function dailyRunway(leafCount: number, publishedAtSec: number, nowMs: number): DailyRunway {
  const s = { leafCount, publishedAt: publishedAtSec } as PracticeSet;
  const firstDay = challengeStart(s);
  const startMs = Date.parse(`${firstDay}T00:00:00Z`);
  const todayMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const daysPlayed = todayMs < startMs ? 0 : Math.min(leafCount, (todayMs - startMs) / DAY_MS + 1);
  const daysRemaining = leafCount - daysPlayed;
  const lastDay = new Date(startMs + (leafCount - 1) * DAY_MS).toISOString().slice(0, 10);
  return {
    firstDay,
    lastDay,
    daysPlayed,
    daysRemaining,
    warn: warnings(leafCount, daysRemaining, daysRemaining),
  };
}

// ---------- RPC ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `getAccountInfo` (base64), spaced by the caller, retried with backoff on 429 and network errors. */
async function getAccountData(rpcUrl: string, pda: string, tries = 6): Promise<Uint8Array | null> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getAccountInfo",
          params: [pda, { encoding: "base64", commitment: "confirmed" }],
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
      const j = (await res.json()) as {
        result?: { value: { data: [string, string] } | null };
        error?: { code: number; message: string };
      };
      if (j.error) throw new Error(`RPC ${j.error.code}: ${j.error.message}`);
      const v = j.result?.value;
      return v ? new Uint8Array(Buffer.from(v.data[0], "base64")) : null;
    } catch (e) {
      if (i + 1 >= tries) throw e;
      await sleep(1000 * 2 ** i);
    }
  }
}

// ---------- report ----------

interface SetRow {
  set_id: number;
  kind: "practice" | "quick" | "royale";
  leaf_count: number;
  n_rug: number;
  n_run: number;
}

async function readDb(sql: Sql, ruleVersion: string) {
  return sql.begin("read only", async (tx) => {
    const sets = (await tx`
      SELECT set_id, kind, leaf_count, n_rug, n_run FROM card_sets
      WHERE published_tx IS NOT NULL ORDER BY set_id`) as unknown as SetRow[];
    // Spare: qualifying cards with an outcome under the rule, whose pool and whose token are in no
    // set (the unique index on card_set_leaves.pool_address forbids reuse even for unpublished
    // sets), one card per token (earliest pool), as freeCandidates/uniqueByToken in sets.ts.
    const [spare] = await tx`
      WITH used_tokens AS (
        SELECT DISTINCT c.base_token FROM card_set_leaves l JOIN cards c USING (pool_address)),
      free AS (
        SELECT DISTINCT ON (c.base_token) c.base_token, o.label, c.origin
        FROM cards c JOIN outcomes o ON o.pool_address = c.pool_address AND o.rule_version = ${ruleVersion}
        WHERE c.qualifies
          AND NOT EXISTS (SELECT 1 FROM card_set_leaves l WHERE l.pool_address = c.pool_address)
          AND c.base_token NOT IN (SELECT base_token FROM used_tokens)
        ORDER BY c.base_token, c.t0, c.pool_address)
      SELECT count(*)::int AS tokens,
        count(*) FILTER (WHERE label = 'RUG')::int AS rug,
        count(*) FILTER (WHERE label = 'RUN')::int AS run,
        count(*) FILTER (WHERE origin = 'live')::int AS live
      FROM free`;
    const [{ has_live }] = (await tx`
      SELECT to_regclass('live_pools') IS NOT NULL AS has_live`) as unknown as [
      { has_live: boolean },
    ];
    let live: Record<string, number> | null = null;
    if (has_live) {
      const [l] = await tx`
        SELECT
          count(*) FILTER (WHERE stage IN ('waiting_24h', 'recorded_24h'))::int AS waiting_card,
          count(*) FILTER (WHERE stage = 'carded')::int AS waiting_result,
          count(*) FILTER (WHERE stage IN ('settled_7d', 'settled_30d'))::int AS settled,
          (SELECT count(*) FROM cards WHERE origin = 'live')::int AS promoted_cards,
          (SELECT count(*) FROM cards WHERE origin = 'live' AND qualifies)::int AS promoted_qualifying
        FROM live_pools`;
      live = l as Record<string, number>;
    }
    return {
      sets,
      spare: spare as { tokens: number; rug: number; run: number; live: number },
      live,
    };
  });
}

const fmt = (n: number | null, d = 1) =>
  n === null ? "-" : Number.isInteger(n) ? String(n) : n.toFixed(d);

async function main() {
  // Not cli.ts's parseFlags: importing cli.ts loads env.ts, which requires the CoinGecko key.
  const argv = process.argv.slice(2);
  const flag = (k: string) => {
    const i = argv.indexOf(`--${k}`);
    const v = i >= 0 ? argv[i + 1] : argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
    return v && !v.startsWith("--") ? v : undefined;
  };
  const flags = { since: flag("since"), rule: flag("rule") };
  const dbUrl = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
  const schema = process.env.BEAGLY_DB_SCHEMA ?? process.env.DATASET_SCHEMA ?? "dataset";
  const rpcUrl = process.env.BEAGLY_RPC ?? "https://api.devnet.solana.com";
  const programId = process.env.BEAGLY_PROGRAM_ID;
  const dailySetId = Number(process.env.DAILY_SET_ID ?? 4);
  const ruleVersion = flags.rule ?? "R6v1";
  const nowMs = Date.now();

  const sql = openDb(dbUrl, schema, { readOnly: true });
  let db: Awaited<ReturnType<typeof readDb>>;
  try {
    db = await readDb(sql, ruleVersion);
  } finally {
    await sql.end();
  }

  const program = programId ? (address(programId) as Address) : undefined;
  const chain = new Map<number, { pda: string; c: OnchainCounters | null; error?: string }>();
  for (const [i, s] of db.sets.entries()) {
    if (i > 0) await sleep(400); // spaced: the public devnet RPC rate-limits bursts
    const [pda] = await findCardSetPda(s.set_id, program);
    try {
      const data = await getAccountData(rpcUrl, pda);
      chain.set(s.set_id, {
        pda,
        c: data ? decodeCardSetCounters(data) : null,
        ...(data ? {} : { error: "account not found" }),
      });
    } catch (e) {
      chain.set(s.set_id, { pda, c: null, error: (e as Error).message });
    }
  }

  const published = [...chain.values()].flatMap((x) => (x.c ? [x.c.publishedAt * 1000] : []));
  let sinceMs = published.length ? Math.min(...published) : nowMs;
  if (flags.since) {
    sinceMs = Date.parse(flags.since);
    if (!Number.isFinite(sinceMs)) throw new Error(`--since is not an ISO date: ${flags.since}`);
  }

  const sets = db.sets.map((s) => {
    const x = chain.get(s.set_id)!;
    const warn: string[] = [];
    const base = { set_id: s.set_id, kind: s.kind, leaf_count: s.leaf_count, pda: x.pda };
    if (!x.c) return { ...base, status: "WARN", warn: [`onchain: ${x.error}`] };
    const c = x.c;
    if (c.leafCount !== s.leaf_count)
      warn.push(`leaf_count onchain ${c.leafCount} != db ${s.leaf_count}`);
    if (c.setId !== s.set_id) warn.push(`set_id onchain ${c.setId} != ${s.set_id}`);
    if (c.kind !== s.kind) warn.push(`kind onchain ${c.kind} != db ${s.kind}`);
    const onchain = {
      used_count: c.usedCount,
      draw_nonce: c.drawNonce.toString(),
      published_at: new Date(c.publishedAt * 1000).toISOString(),
    };
    if (s.set_id === dailySetId) {
      const d = dailyRunway(s.leaf_count, c.publishedAt, nowMs);
      warn.push(...d.warn);
      return {
        ...base,
        ...onchain,
        use: "daily",
        daily: {
          first_day: d.firstDay,
          last_day: d.lastDay,
          days_played: d.daysPlayed,
          days_remaining: d.daysRemaining,
        },
        remaining: d.daysRemaining,
        days_left: d.daysRemaining,
        status: warn.length ? "WARN" : "OK",
        warn,
      };
    }
    if (s.kind === "practice")
      return {
        ...base,
        ...onchain,
        use: "reusable",
        remaining: "reusable",
        status: warn.length ? "WARN" : "OK",
        warn,
      };
    const r = runway({
      leafCount: s.leaf_count,
      used: c.usedCount,
      publishedAtMs: c.publishedAt * 1000,
      sinceMs,
      nowMs,
    });
    warn.push(...r.warn);
    return {
      ...base,
      ...onchain,
      use: "single-use",
      remaining: r.remaining,
      window_days: Number(r.elapsedDays.toFixed(3)),
      used_per_day: Number(r.usedPerDay.toFixed(3)),
      days_left: r.daysLeft === null ? null : Number(r.daysLeft.toFixed(1)),
      status: warn.length ? "WARN" : "OK",
      warn,
    };
  });

  const out = {
    as_of: new Date(nowMs).toISOString(),
    since: new Date(sinceMs).toISOString(),
    rpc: rpcUrl,
    schema,
    rule_version: ruleVersion,
    daily_set_id: dailySetId,
    sets,
    spare: { ...db.spare, fifty_fifty_capacity: fiftyFiftyCapacity(db.spare.rug, db.spare.run) },
    live_recorder: db.live,
    warn: sets.some((s) => s.status === "WARN"),
  };

  const e = (l: string) => process.stderr.write(`${l}\n`);
  e(`Card inventory ${out.as_of} (since ${out.since}, ${schema}, ${rpcUrl})`);
  // console.table writes to stdout; this Console writes it to stderr.
  new console.Console(process.stderr).table(
    sets.map((s) => {
      const r = s as Record<string, unknown>;
      return {
        set: s.set_id,
        kind: s.kind,
        use: r.use ?? "-",
        leaves: s.leaf_count,
        used: r.used_count ?? "-",
        draws: r.draw_nonce ?? "-",
        remaining: r.remaining ?? "-",
        "per day": r.used_per_day ?? "-",
        "days left": fmt((r.days_left as number | null) ?? null),
        status: s.status,
      };
    }),
  );
  for (const s of sets) for (const w of s.warn) e(`WARN set ${s.set_id}: ${w}`);
  const d = sets.find((s) => s.set_id === dailySetId) as
    | { daily?: { first_day: string; last_day: string; days_played: number } }
    | undefined;
  if (d?.daily)
    e(
      `Daily set ${dailySetId}: day 1 = ${d.daily.first_day}, last day ${d.daily.last_day}, ${d.daily.days_played} played`,
    );
  e(
    `Spare (${ruleVersion}, qualifying, in no set, one per token): ${db.spare.tokens} tokens, RUG ${db.spare.rug}, RUN ${db.spare.run}, 50:50 set up to ${out.spare.fifty_fifty_capacity} (live origin ${db.spare.live})`,
  );
  e(
    db.live
      ? `Live recorder: waiting for card ${db.live.waiting_card}, waiting for result ${db.live.waiting_result}, settled ${db.live.settled}, promoted cards ${db.live.promoted_cards} (${db.live.promoted_qualifying} qualifying)`
      : "Live recorder: tables not present",
  );
  process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exitCode = out.warn ? 2 : 0;
}

if (import.meta.main) await main();
