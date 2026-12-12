import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { openDb, type Sql } from "../../src/data/db.ts";
import { explainReveal, type HistoryCard, hints } from "../../src/detective/detective.ts";
import { bucketIndex, FEATURE_DEFS } from "../../src/detective/features.ts";
import { loadCard, loadHistory } from "../../src/detective/load.ts";

// Reads the real dataset schema through a read-only connection (Postgres refuses any write).
// Skips with a reason when local Postgres or the dataset is not there. No CoinGecko calls.
const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const RULE = "R6v1";
let sql: Sql | null = null;
let skip: string | false = false;
let pools: string[] = [];

before(async () => {
  try {
    sql = openDb(url, "dataset", { readOnly: true });
    const [ro] = await sql`SHOW default_transaction_read_only`;
    assert.equal(ro?.default_transaction_read_only, "on");
    const rows = await sql`
      SELECT c.pool_address FROM cards c JOIN outcomes o
        ON o.pool_address = c.pool_address AND o.rule_version = ${RULE}
      WHERE c.qualifies ORDER BY md5(c.pool_address) LIMIT 3`;
    pools = rows.map((r) => r.pool_address as string);
    if (pools.length < 3) skip = "fewer than 3 qualifying cards with an R6v1 outcome in dataset";
  } catch (e) {
    skip = `local Postgres / dataset schema not available: ${(e as Error).message}`;
  }
});
after(async () => {
  await sql?.end();
});

test("real cards: every hint's numbers recount from the other revealed cards", async (t) => {
  if (skip || !sql) return t.skip(skip || "no db");
  for (const pool of pools) {
    const card = await loadCard(sql, pool, RULE);
    assert.ok(card);
    const history = await loadHistory(sql, RULE, { excludeBaseToken: card.baseToken });
    assert.ok(history.length > 500, `history ${history.length}`);
    assert.ok(!history.some((h) => h.id === card.id));
    const o = { ruleVersion: RULE, asOf: Math.floor(Date.now() / 1000) };
    const r = hints({ id: card.id, x: card.x }, history, o);
    assert.equal(r.base.n, history.length);
    for (const h of r.hints) {
      const def = FEATURE_DEFS.find((d) => d.key === h.feature);
      assert.ok(def);
      const same = history.filter((c) => {
        const v = c.x[h.feature];
        return v !== null && bucketIndex(def, v) === bucketIndex(def, h.value);
      });
      assert.equal(h.bucket.n, same.length);
      assert.equal(h.bucket.rug, same.filter((c) => c.label === "RUG").length);
      assert.ok(h.bucket.n >= 30);
      assert.ok(!h.source.cards.ids.includes(card.id));
      assert.match(
        h.text.en,
        new RegExp(`^Of ${h.bucket.n.toLocaleString("en-US")} earlier cards`),
      );
      assert.match(
        h.text.id,
        new RegExp(`^Dari ${h.bucket.n.toLocaleString("id-ID").replace(".", "\\.")} kartu`),
      );
    }
    // Leak check on real rows: the card in play with either answer changes nothing.
    for (const label of ["RUG", "RUN"] as const) {
      const self: HistoryCard = { ...card, setId: null, ruleVersion: RULE, label, revealedAt: 0 };
      assert.deepEqual(hints({ id: card.id, x: card.x }, [...history, self], o), r);
    }
    if (card.label) {
      const rev = explainReveal({ id: card.id, x: card.x }, card.label, history, o);
      for (const c of rev.clues) assert.equal(c.pointsTo, card.label);
    }
  }
});

test("the read-only connection refuses writes", async (t) => {
  if (skip || !sql) return t.skip(skip || "no db");
  // A temp table never touches the dataset schema, and Postgres still refuses it.
  await assert.rejects(sql`CREATE TEMP TABLE detective_probe (x int)`, /read-only transaction/);
});

test("CLI data:detective prints hints for a real card (read-only)", async (t) => {
  if (skip) return t.skip(skip);
  if (!process.env.BEAGLY_ENV_FILE) return t.skip("BEAGLY_ENV_FILE not set (env.ts needs it)");
  const cli = fileURLToPath(new URL("../../src/data/cli.ts", import.meta.url));
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [cli, "detective", "--pool", pools[0] as string],
    { env: process.env },
  );
  assert.match(stdout, new RegExp(`^Card ${pools[0]}`));
  assert.match(stdout, /Hints \(D1v1, R6v1\); revealed cards used: \d+/);
  assert.match(stdout, /Reveal: (RUG|RUN)/);
});
