// Card sets (A13): Practice, Quick and Royale, built from labelled qualifying cards.
// - 50 RUG : 50 RUN by default (DEFAULT_RUG_SHARE); within each label, every venue gets a quota
//   proportional to its share of that label's candidates (so P(label | venue) in a set follows the
//   data, rescaled to the deck), and each venue's picks go round-robin over launch weeks;
// - one card per token, and a card is in at most one set;
// - several sets built together (planSets) first split the candidates per (label, venue) in
//   proportion to the set sizes, so a set built later is not left with a drained venue mix;
// - leaf order shuffled by the seed, so labels are not grouped;
// - per-leaf salt = HMAC-SHA256(SALT_MASTER_KEY, set_id u32 LE || leaf_index u32 LE);
// - meta, leaf and tree hashing from @beagly/shared (same bytes as the program).
import { createHash, createHmac } from "node:crypto";
import { addressBytes, cardMetaHash, leafHash } from "@beagly/shared";
import type { Address } from "@solana/kit";
import type { Ctx } from "./context.ts";
import { buildTree, MAX_LEAVES, verifyTree } from "./merkle.ts";
import { DEFAULT_RUG_SHARE, DEFAULT_RULE, RULES, type Rule } from "./rules.ts";

export type SetKind = "practice" | "quick" | "royale";

export interface Candidate {
  pool_address: string;
  base_token: string;
  venue: string;
  launch_week: string;
  label: "RUG" | "RUN";
  snapshot_sha256: string;
}

const rank = (...p: (string | number)[]) => createHash("sha256").update(p.join("|")).digest("hex");

/** Round-robin over (venue, week) buckets, each bucket in seeded order. */
function spread(cands: Candidate[], n: number, seed: string): Candidate[] {
  const buckets = new Map<string, Candidate[]>();
  for (const c of cands) {
    const k = `${c.venue}|${c.launch_week}`;
    const list = buckets.get(k) ?? [];
    list.push(c);
    buckets.set(k, list);
  }
  const lists = [...buckets.entries()]
    .sort((a, b) => rank(seed, a[0]).localeCompare(rank(seed, b[0])))
    .map(([, l]) =>
      l.sort((a, b) => rank(seed, a.pool_address).localeCompare(rank(seed, b.pool_address))),
    );
  const out: Candidate[] = [];
  for (let i = 0; out.length < n; i++) {
    let any = false;
    for (const l of lists) {
      const c = l[i];
      if (!c) continue;
      any = true;
      out.push(c);
      if (out.length === n) break;
    }
    if (!any) break;
  }
  return out;
}

/** Largest-remainder split of `n` over `weights` (deterministic, ties by index). */
function apportion(n: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (total === 0 || n === 0) return weights.map(() => 0);
  const exact = weights.map((w) => (n * w) / total);
  const out = exact.map(Math.floor);
  const order = exact
    .map((e, i) => ({ i, r: e - Math.floor(e) }))
    .sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0, left = n - out.reduce((a, b) => a + b, 0); left > 0; k++, left--)
    out[order[k % order.length]!.i]! += 1;
  return out;
}

const byVenue = (cands: Candidate[]) => {
  const m = new Map<string, Candidate[]>();
  for (const c of cands) m.set(c.venue, [...(m.get(c.venue) ?? []), c]);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
};

/** Pick `n` of one label: per-venue quotas proportional to supply, weeks round-robin inside. */
function pickLabel(cands: Candidate[], n: number, seed: string): Candidate[] {
  const venues = byVenue(cands);
  const quota = apportion(
    n,
    venues.map(([, l]) => l.length),
  );
  const out: Candidate[] = [];
  venues.forEach(([v, l], i) => {
    out.push(...spread(l, Math.min(quota[i]!, l.length), `${seed}|${v}`));
  });
  if (out.length < n) {
    // A venue ran short (only when rounding hits a tiny venue): top up from the rest, spread.
    const taken = new Set(out.map((c) => c.pool_address));
    out.push(
      ...spread(
        cands.filter((c) => !taken.has(c.pool_address)),
        n - out.length,
        `${seed}|topup`,
      ),
    );
  }
  return out;
}

function uniqueByToken(cands: Candidate[], seed: string): Candidate[] {
  // One card per token: keep the seeded-first pool of each token.
  const byToken = new Map<string, Candidate>();
  for (const c of [...cands].sort((a, b) =>
    rank(seed, a.pool_address).localeCompare(rank(seed, b.pool_address)),
  ))
    if (!byToken.has(c.base_token)) byToken.set(c.base_token, c);
  return [...byToken.values()];
}

export function selectCards(
  cands: Candidate[],
  o: { size: number; rugShare: number; seed: string },
): Candidate[] {
  const unique = uniqueByToken(cands, o.seed);
  const nRug = Math.round(o.size * o.rugShare);
  const nRun = o.size - nRug;
  const rugAll = unique.filter((c) => c.label === "RUG");
  const runAll = unique.filter((c) => c.label === "RUN");
  if (rugAll.length < nRug || runAll.length < nRun)
    throw new Error(
      `not enough cards for ${o.size} at ${o.rugShare} RUG: have ${rugAll.length}/${nRug} RUG, ${runAll.length}/${nRun} RUN`,
    );
  const rug = pickLabel(rugAll, nRug, `${o.seed}|RUG`);
  const run = pickLabel(runAll, nRun, `${o.seed}|RUN`);
  return [...rug, ...run].sort((a, b) =>
    rank(o.seed, "order", a.pool_address).localeCompare(rank(o.seed, "order", b.pool_address)),
  );
}

/**
 * Split candidates between several sets before selection: each (label, venue) stratum is cut in
 * proportion to the set sizes, in launch-week then seeded order, so every set sees the same
 * venue × label mix and none is left with what earlier sets did not take.
 */
export function planSets(cands: Candidate[], sizes: number[], seed: string): Candidate[][] {
  const unique = uniqueByToken(cands, seed);
  const parts: Candidate[][] = sizes.map(() => []);
  const strata = new Map<string, Candidate[]>();
  for (const c of unique) {
    const k = `${c.label}|${c.venue}`;
    strata.set(k, [...(strata.get(k) ?? []), c]);
  }
  for (const [k, list] of [...strata.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort(
      (a, b) =>
        a.launch_week.localeCompare(b.launch_week) ||
        rank(seed, k, a.pool_address).localeCompare(rank(seed, k, b.pool_address)),
    );
    // D'Hondt-style: each next card goes to the set furthest below its share of this stratum.
    const got = sizes.map(() => 0);
    for (const c of list) {
      let best = 0;
      for (let j = 1; j < sizes.length; j++)
        if ((got[j]! + 1) / sizes[j]! < (got[best]! + 1) / sizes[best]!) best = j;
      got[best]! += 1;
      parts[best]!.push(c);
    }
  }
  return parts;
}

/** RUG share per venue in a selection, for the balance check printed after a build. */
export function venueMix(cards: Candidate[]): { venue: string; n: number; rug: number }[] {
  return byVenue(cards).map(([venue, l]) => ({
    venue,
    n: l.length,
    rug: l.filter((c) => c.label === "RUG").length,
  }));
}

const u32le = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

export function leafSalt(masterKeyHex: string, setId: number, leafIndex: number): Uint8Array {
  return new Uint8Array(
    createHmac("sha256", Buffer.from(masterKeyHex, "hex"))
      .update(Buffer.concat([u32le(setId), u32le(leafIndex)]))
      .digest(),
  );
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

export interface BuiltLeaf {
  leaf_index: number;
  pool_address: string;
  outcome: 0 | 1;
  snapshot_sha256: string;
  meta_hash: string;
  salt: string;
  leaf_hash: string;
  proof: string[];
}

export function buildLeaves(
  setId: number,
  cards: Candidate[],
  rule: Rule,
  saltKeyHex: string,
): { leaves: BuiltLeaf[]; root: string; depth: number } {
  if (cards.length > MAX_LEAVES) throw new Error(`a set holds at most ${MAX_LEAVES} cards`);
  const raw = cards.map((c, i) => {
    const meta = cardMetaHash(
      addressBytes(c.base_token as Address),
      addressBytes(c.pool_address as Address),
      Buffer.from(c.snapshot_sha256, "hex"),
      rule.code,
    );
    const salt = leafSalt(saltKeyHex, setId, i);
    const outcome: 0 | 1 = c.label === "RUG" ? 1 : 0;
    return { c, meta, salt, outcome, leaf: leafHash(setId, i, outcome, meta, salt) };
  });
  const tree = buildTree(raw.map((r) => r.leaf));
  if (
    !verifyTree(
      raw.map((r) => r.leaf),
      tree,
    )
  )
    throw new Error("merkle proof check failed");
  return {
    root: hex(tree.root),
    depth: tree.depth,
    leaves: raw.map((r, i) => ({
      leaf_index: i,
      pool_address: r.c.pool_address,
      outcome: r.outcome,
      snapshot_sha256: r.c.snapshot_sha256,
      meta_hash: hex(r.meta),
      salt: hex(r.salt),
      leaf_hash: hex(r.leaf),
      proof: (tree.proofs[i] ?? []).map(hex),
    })),
  };
}

export interface SetOptions {
  kind: SetKind;
  size: number;
  rugShare?: number;
  seed: string;
  ruleVersion?: string;
  saltKeyHex: string;
  /** Restrict candidates to these card pools. */
  only?: string[];
}

/** Qualifying, labelled cards whose token is in no set yet. */
async function freeCandidates(sql: Ctx["sql"], ruleVersion: string, only?: string[]) {
  const onlyClause = only ? sql`AND c.pool_address IN ${sql(only)}` : sql``;
  return (await sql`
    SELECT c.pool_address, c.base_token, c.venue, to_char(c.launch_week, 'YYYY-MM-DD') AS launch_week,
      o.label, c.snapshot_sha256
    FROM cards c JOIN outcomes o ON o.pool_address = c.pool_address AND o.rule_version = ${ruleVersion}
    WHERE c.qualifies ${onlyClause}
      AND NOT EXISTS (SELECT 1 FROM card_set_leaves l WHERE l.pool_address = c.pool_address)
      AND NOT EXISTS (SELECT 1 FROM card_set_leaves l JOIN cards c2 USING (pool_address)
                      WHERE c2.base_token = c.base_token)`) as unknown as Candidate[];
}

/**
 * Largest gap, over venues with at least `minN` cards in every set, between the highest and lowest
 * RUG share of that venue across the sets. A big gap means a venue tells the answer in one set.
 */
export function venueGap(sets: Candidate[][], minN = 30): { venue: string; gap: number } {
  const venues = new Set(sets.flat().map((c) => c.venue));
  let worst = { venue: "", gap: 0 };
  for (const v of venues) {
    const rates = sets.map((s) => {
      const l = s.filter((c) => c.venue === v);
      return l.length >= minN ? l.filter((c) => c.label === "RUG").length / l.length : null;
    });
    if (rates.some((r) => r === null)) continue;
    const gap = Math.max(...(rates as number[])) - Math.min(...(rates as number[]));
    if (gap > worst.gap) worst = { venue: v, gap };
  }
  return worst;
}

export interface PlanOptions {
  sets: { kind: SetKind; size: number; seed?: string }[];
  rugShare?: number;
  ruleVersion?: string;
  seed: string;
  saltKeyHex: string;
  /** Refuse the plan when one venue's RUG share differs more than this between sets. */
  maxVenueGap?: number;
}

/** Build several sets from one split of the free candidates (see planSets). */
export async function createPlannedSets(ctx: Pick<Ctx, "sql" | "log">, o: PlanOptions) {
  const rule = RULES.find((r) => r.version === (o.ruleVersion ?? DEFAULT_RULE.version));
  if (!rule) throw new Error(`unknown rule ${o.ruleVersion}`);
  const rugShare = o.rugShare ?? DEFAULT_RUG_SHARE;
  const cands = await freeCandidates(ctx.sql, rule.version);
  const parts = planSets(
    cands,
    o.sets.map((s) => s.size),
    o.seed,
  );
  const seeds = o.sets.map((s) => s.seed ?? `${s.kind}-v1`);
  // Dry run with the same inputs createCardSet will see, then check the venue balance.
  const picks = o.sets.map((s, i) =>
    selectCards(parts[i]!, { size: s.size, rugShare, seed: seeds[i]! }),
  );
  for (const [i, p] of picks.entries())
    ctx.log(
      `plan ${o.sets[i]!.kind}: ${venueMix(p)
        .map((m) => `${m.venue} ${m.rug}/${m.n}`)
        .join(", ")}`,
    );
  const gap = venueGap(picks);
  const max = o.maxVenueGap ?? 0.15;
  if (gap.gap > max)
    throw new Error(
      `venue ${gap.venue} RUG share differs by ${(gap.gap * 100).toFixed(1)} points between sets (max ${max * 100})`,
    );
  const out = [];
  for (const [i, s] of o.sets.entries())
    out.push(
      await createCardSet(ctx, {
        kind: s.kind,
        size: s.size,
        rugShare,
        seed: seeds[i]!,
        ruleVersion: rule.version,
        saltKeyHex: o.saltKeyHex,
        only: parts[i]!.map((c) => c.pool_address),
      }),
    );
  return out;
}

export async function createCardSet(ctx: Pick<Ctx, "sql" | "log">, o: SetOptions) {
  const rule = RULES.find((r) => r.version === (o.ruleVersion ?? DEFAULT_RULE.version));
  if (!rule) throw new Error(`unknown rule ${o.ruleVersion}`);
  const rugShare = o.rugShare ?? DEFAULT_RUG_SHARE;
  const cands = await freeCandidates(ctx.sql, rule.version, o.only);
  const picked = selectCards(cands, { size: o.size, rugShare, seed: o.seed });
  return ctx.sql.begin(async (tx) => {
    await tx`LOCK TABLE card_sets IN EXCLUSIVE MODE`;
    const [m] = await tx`SELECT coalesce(max(set_id), 0)::int + 1 AS id FROM card_sets`;
    const setId = Number(m?.id);
    const built = buildLeaves(setId, picked, rule, o.saltKeyHex);
    const nRug = picked.filter((c) => c.label === "RUG").length;
    await tx`
      INSERT INTO card_sets (set_id, kind, rule_version, rule_code, seed, leaf_count, depth, n_rug,
        n_run, merkle_root, params)
      VALUES (${setId}, ${o.kind}, ${rule.version}, ${rule.code}, ${o.seed}, ${picked.length},
        ${built.depth}, ${nRug}, ${picked.length - nRug}, ${built.root},
        ${tx.json({ size: o.size, rugShare, candidates: cands.length } as never)})`;
    const rows = built.leaves.map((l) => ({ set_id: setId, ...l, proof: tx.json(l.proof) }));
    for (let i = 0; i < rows.length; i += 500)
      await tx`INSERT INTO card_set_leaves ${tx(rows.slice(i, i + 500) as never)}`;
    ctx.log(
      `set ${setId} (${o.kind}, ${rule.version}): ${picked.length} cards, ${nRug} RUG, root ${built.root}`,
    );
    return { setId, root: built.root, depth: built.depth, nRug, size: picked.length };
  });
}
