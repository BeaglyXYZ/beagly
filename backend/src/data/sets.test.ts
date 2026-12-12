import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { addressBytes, cardMetaHash, leafHash, rootFromProof } from "@beagly/shared";
import { type Address, getAddressDecoder } from "@solana/kit";
import { R7_V1 } from "./rules.ts";
import { buildLeaves, type Candidate, leafSalt, selectCards } from "./sets.ts";

const KEY = "11".repeat(32);
const addr = (s: string) =>
  getAddressDecoder().decode(createHash("sha256").update(s).digest()) as string;

function pool(n: number, label: "RUG" | "RUN", venue = "pumpswap", week = "2026-10-05"): Candidate {
  return {
    pool_address: addr(`pool${label}${n}${venue}${week}`),
    base_token: addr(`token${label}${n}${venue}${week}`),
    venue,
    launch_week: week,
    label,
    snapshot_sha256: createHash("sha256").update(`snap${n}${label}`).digest("hex"),
  };
}

const many = () => {
  const out: Candidate[] = [];
  for (const venue of ["pumpswap", "raydium", "meteora-dbc"])
    for (const week of ["2026-09-07", "2026-10-05", "2026-11-02"])
      for (let i = 0; i < 6; i++) out.push(pool(i, i < 4 ? "RUG" : "RUN", venue, week));
  return out; // 54 cards: 36 RUG, 18 RUN
};

test("selects exactly 60 RUG : 40 RUN, deterministically", () => {
  const s = selectCards(many(), { size: 30, rugShare: 0.6, seed: "a" });
  assert.equal(s.length, 30);
  assert.equal(s.filter((c) => c.label === "RUG").length, 18);
  assert.deepEqual(s, selectCards(many(), { size: 30, rugShare: 0.6, seed: "a" }));
  assert.notDeepEqual(s, selectCards(many(), { size: 30, rugShare: 0.6, seed: "b" }));
});

test("spreads picks across venue and launch-week buckets", () => {
  const s = selectCards(many(), { size: 18, rugShare: 0.5, seed: "x" });
  const buckets = new Map<string, number>();
  for (const c of s)
    buckets.set(
      `${c.venue}|${c.launch_week}`,
      (buckets.get(`${c.venue}|${c.launch_week}`) ?? 0) + 1,
    );
  assert.equal(buckets.size, 9, "every bucket is used");
  for (const n of buckets.values()) assert.equal(n, 2);
});

test("one card per token, and labels are interleaved in leaf order", () => {
  const dup = { ...pool(99, "RUG"), base_token: many()[0]?.base_token as string };
  const s = selectCards([...many(), dup], { size: 54, rugShare: 36 / 54, seed: "z" });
  assert.equal(new Set(s.map((c) => c.base_token)).size, s.length);
  const firstHalfRug = s.slice(0, 27).filter((c) => c.label === "RUG").length;
  assert.ok(firstHalfRug > 5 && firstHalfRug < 27, "not grouped by label");
});

test("refuses a ratio the pool of cards cannot meet", () => {
  assert.throws(() => selectCards(many(), { size: 40, rugShare: 0.4, seed: "a" }), /not enough/);
});

test("leaf salt is HMAC-SHA256(key, set_id u32 LE || leaf_index u32 LE)", () => {
  const expected = createHmac("sha256", Buffer.from(KEY, "hex"))
    .update(Buffer.from([7, 0, 0, 0, 5, 0, 0, 0]))
    .digest("hex");
  assert.equal(Buffer.from(leafSalt(KEY, 7, 5)).toString("hex"), expected);
  assert.notEqual(Buffer.from(leafSalt(KEY, 7, 6)).toString("hex"), expected);
});

test("built leaves use @beagly/shared hashing and every proof reaches the root", () => {
  const cards = selectCards(many(), { size: 20, rugShare: 0.6, seed: "s" });
  const b = buildLeaves(3, cards, R7_V1, KEY);
  assert.equal(b.depth, 5);
  for (const l of b.leaves) {
    const c = cards[l.leaf_index] as Candidate;
    const meta = cardMetaHash(
      addressBytes(c.base_token as Address),
      addressBytes(c.pool_address as Address),
      Buffer.from(c.snapshot_sha256, "hex"),
      R7_V1.code,
    );
    assert.equal(l.meta_hash, Buffer.from(meta).toString("hex"));
    assert.equal(l.outcome, c.label === "RUG" ? 1 : 0);
    const leaf = leafHash(3, l.leaf_index, l.outcome, meta, leafSalt(KEY, 3, l.leaf_index));
    assert.equal(l.leaf_hash, Buffer.from(leaf).toString("hex"));
    const root = rootFromProof(
      leaf,
      l.leaf_index,
      l.proof.map((p) => Buffer.from(p, "hex")),
    );
    assert.equal(Buffer.from(root).toString("hex"), b.root);
  }
  // Flipping an outcome bit breaks the proof.
  const l0 = b.leaves[0] as (typeof b.leaves)[number];
  const forged = leafHash(
    3,
    0,
    l0.outcome === 1 ? 0 : 1,
    Buffer.from(l0.meta_hash, "hex"),
    Buffer.from(l0.salt, "hex"),
  );
  assert.notEqual(
    Buffer.from(
      rootFromProof(
        forged,
        0,
        l0.proof.map((p) => Buffer.from(p, "hex")),
      ),
    ).toString("hex"),
    b.root,
  );
});
