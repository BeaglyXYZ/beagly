// #70: hints for the Practice set from cards whose answer is already public, on the real dataset
// (read-only). Skipped with the reason when Postgres or a published Practice set is not there.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openDb, type Sql } from "../../src/data/db.ts";
import { type HistoryCard, hints, type Options } from "../../src/detective/detective.ts";
import { cardInPlay, loadRevealedHistory } from "../../src/detective/history.ts";

const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
let sql: Sql;
let skip: string | false = false;
let practice: { setId: number; leafCount: number; publishedAt: number } | null = null;
let history: HistoryCard[] = [];
let opts: Options;

before(async () => {
  try {
    sql = openDb(url, "dataset", { readOnly: true });
    // The Practice set the game serves: the OLDEST published one (the newest is the Daily set).
    const [s] = await sql`
      SELECT set_id, leaf_count, rule_version, extract(epoch FROM created_at)::bigint AS at
      FROM card_sets WHERE kind = 'practice' AND published_tx IS NOT NULL
      ORDER BY set_id LIMIT 1`;
    if (!s) {
      skip = "no published Practice set";
      return;
    }
    practice = {
      setId: Number(s.set_id),
      leafCount: Number(s.leaf_count),
      publishedAt: Number(s.at),
    };
    history = await loadRevealedHistory(sql, [
      { setId: practice.setId, revealedAt: practice.publishedAt },
    ]);
    opts = { ruleVersion: String(s.rule_version), asOf: practice.publishedAt + 1 };
  } catch (e) {
    skip = `local Postgres not reachable (${(e as Error).message})`;
  }
});
after(async () => {
  await sql?.end();
});

test("history is one row per leaf, one token per card, labelled with the set's rule", async (t) => {
  if (skip || !practice) return t.skip(skip || "no set");
  assert.equal(history.length, practice.leafCount);
  assert.equal(new Set(history.map((h) => h.token)).size, history.length);
  assert.ok(history.every((h) => h.ruleVersion === opts.ruleVersion && h.label !== null));
  const rug = history.filter((h) => h.label === "RUG").length;
  console.log(`set ${practice.setId}: ${history.length} cards, ${rug} RUG`);
});

test("LEAK: before the publish time nothing counts; per-leaf reveals count only from their time", async (t) => {
  if (skip || !practice) return t.skip(skip || "no set");
  const c = await cardInPlay(sql, practice.setId, 0);
  assert.ok(c);
  const early = hints(c, history, { ...opts, asOf: practice.publishedAt - 1 });
  assert.equal(early.base.n, 0);
  assert.equal(early.hints.length, 0);
  const daily = await loadRevealedHistory(sql, [
    {
      setId: practice.setId,
      leaves: [
        { leafIndex: 1, revealedAt: 100 },
        { leafIndex: 2, revealedAt: 200 },
      ],
    },
  ]);
  assert.deepEqual(
    daily.map((h) => [h.id, h.revealedAt]),
    [
      [`${practice.setId}:1`, 100],
      [`${practice.setId}:2`, 200],
    ],
  );
});

test("LEAK: the card in play never counts, and hints do not depend on its own label", async (t) => {
  if (skip || !practice) return t.skip(skip || "no set");
  for (let leaf = 0; leaf < practice.leafCount; leaf += 37) {
    const c = await cardInPlay(sql, practice.setId, leaf);
    assert.ok(c);
    const r = hints(c, history, opts);
    assert.equal(r.base.n, history.length - 1);
    for (const h of r.hints) assert.ok(!h.source.cards.ids.includes(c.id));
    const flipped = history.map((h) =>
      h.id === c.id ? { ...h, label: h.label === "RUG" ? ("RUN" as const) : ("RUG" as const) } : h,
    );
    assert.deepEqual(hints(c, flipped, opts), r);
  }
});

test("hints work from day one: count of Practice cards with at least one hint", async (t) => {
  if (skip || !practice) return t.skip(skip || "no set");
  let withHint = 0;
  let total = 0;
  for (let leaf = 0; leaf < practice.leafCount; leaf++) {
    const c = await cardInPlay(sql, practice.setId, leaf);
    assert.ok(c);
    const r = hints(c, history, opts);
    if (r.hints.length > 0) withHint++;
    total += r.hints.length;
  }
  console.log(`hints: ${withHint}/${practice.leafCount} cards have ≥1 hint (${total} hints)`);
  assert.ok(withHint > practice.leafCount / 2, "most cards should get a hint");
});
