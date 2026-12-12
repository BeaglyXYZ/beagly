import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";

// Needs local Postgres (docker compose up -d). DATABASE_URL comes from the env file.
const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const schema = "dataset_it_migrate";
let sql: Sql;

before(async () => {
  sql = openDb(url, schema);
  await dropSchema(sql, schema);
});
after(async () => {
  await dropSchema(sql, schema);
  await sql.end();
});

test("migrations apply from an empty schema and re-running is a no-op", async () => {
  const first = await migrate(sql, schema);
  assert.ok(first.length >= 1, "at least one migration applied");
  const tables = await sql`
    SELECT table_name FROM information_schema.tables WHERE table_schema = ${schema}`;
  const names = new Set(tables.map((t) => String(t.table_name)));
  for (const t of ["api_calls", "pools", "ohlcv_hourly", "discovery_pages", "schema_migrations"])
    assert.ok(names.has(t), `table ${t} exists`);
  const second = await migrate(sql, schema);
  assert.deepEqual(second, []);
  const [n] = await sql`SELECT count(*)::int AS n FROM schema_migrations`;
  assert.equal(n?.n, first.length);
});

test("refuses to drop the real dataset schema", async () => {
  await assert.rejects(dropSchema(sql, "dataset"), /refusing/);
});
