// #69: every card in a published set has public sources that name and date nothing, checked
// against the real dataset (read-only). Skipped with the reason when Postgres is not there.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openDb, type Sql } from "../../src/data/db.ts";
import { assertPublicSource, publicSources, type StoredSource } from "../../src/data/sources.ts";

const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
let sql: Sql;
let skip: string | false = false;

before(async () => {
  try {
    sql = openDb(url, "dataset", { readOnly: true });
    await sql`SELECT 1`;
  } catch (e) {
    skip = `local Postgres not reachable (${(e as Error).message})`;
  }
});
after(async () => {
  await sql?.end();
});

test("public sources of every card in a published set leak no address, symbol or time", async (t) => {
  if (skip) return t.skip(skip);
  const rows = await sql`
    SELECT l.set_id, c.pool_address, c.base_token, c.t0, c.sources, p.base_symbol, p.pool_name
    FROM card_set_leaves l
      JOIN card_sets s ON s.set_id = l.set_id AND s.published_tx IS NOT NULL
      JOIN cards c ON c.pool_address = l.pool_address
      LEFT JOIN pools p ON p.pool_address = l.pool_address`;
  if (rows.length === 0) return t.skip("no published card set");
  let n = 0;
  for (const r of rows) {
    const stored = r.sources as StoredSource[];
    const pub = publicSources(stored);
    assert.equal(pub.length, stored.length);
    // The raw form really does leak: that is why it must never be served before the reveal.
    assert.ok(stored.some((s) => s.endpoint.includes(String(r.pool_address))));
    for (const s of pub) assertPublicSource(s);
    const text = JSON.stringify(pub);
    for (const x of [r.pool_address, r.base_token])
      assert.ok(!text.includes(String(x)), "address in public sources");
    const t0 = Math.floor(new Date(r.t0 as string).getTime() / 1000);
    assert.ok(!text.includes(String(t0).slice(0, 7)), "launch time digits");
    n++;
  }
  console.log(`public sources checked for ${n} cards in published sets`);
});
