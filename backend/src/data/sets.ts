// Card sets (A13): Practice, Quick and Royale, built from labelled qualifying cards.
// - 60 RUG : 40 RUN by default, spread round-robin over (venue, launch week) buckets;
// - one card per token, and a card is in at most one set;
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

export function selectCards(
  cands: Candidate[],
  o: { size: number; rugShare: number; seed: string },
): Candidate[] {
  // One card per token: keep the seeded-first pool of each token.
  const byToken = new Map<string, Candidate>();
  for (const c of [...cands].sort((a, b) =>
    rank(o.seed, a.pool_address).localeCompare(rank(o.seed, b.pool_address)),
  ))
    if (!byToken.has(c.base_token)) byToken.set(c.base_token, c);
  const unique = [...byToken.values()];
  const nRug = Math.round(o.size * o.rugShare);
  const nRun = o.size - nRug;
  const rug = spread(
    unique.filter((c) => c.label === "RUG"),
    nRug,
    `${o.seed}|RUG`,
  );
  const run = spread(
    unique.filter((c) => c.label === "RUN"),
    nRun,
    `${o.seed}|RUN`,
  );
  if (rug.length < nRug || run.length < nRun)
    throw new Error(
      `not enough cards for ${o.size} at ${o.rugShare} RUG: have ${rug.length}/${nRug} RUG, ${run.length}/${nRun} RUN`,
    );
  return [...rug, ...run].sort((a, b) =>
    rank(o.seed, "order", a.pool_address).localeCompare(rank(o.seed, "order", b.pool_address)),
  );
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

export async function createCardSet(ctx: Pick<Ctx, "sql" | "log">, o: SetOptions) {
  const rule = RULES.find((r) => r.version === (o.ruleVersion ?? DEFAULT_RULE.version));
  if (!rule) throw new Error(`unknown rule ${o.ruleVersion}`);
  const rugShare = o.rugShare ?? DEFAULT_RUG_SHARE;
  const only = o.only ? ctx.sql`AND c.pool_address IN ${ctx.sql(o.only)}` : ctx.sql``;
  const cands = (await ctx.sql`
    SELECT c.pool_address, c.base_token, c.venue, to_char(c.launch_week, 'YYYY-MM-DD') AS launch_week,
      o.label, c.snapshot_sha256
    FROM cards c JOIN outcomes o ON o.pool_address = c.pool_address AND o.rule_version = ${rule.version}
    WHERE c.qualifies ${only}
      AND NOT EXISTS (SELECT 1 FROM card_set_leaves l WHERE l.pool_address = c.pool_address)
      AND NOT EXISTS (SELECT 1 FROM card_set_leaves l JOIN cards c2 USING (pool_address)
                      WHERE c2.base_token = c.base_token)`) as unknown as Candidate[];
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
