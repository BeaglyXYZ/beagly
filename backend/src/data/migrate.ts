import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assertSchemaName, type Sql } from "./db.ts";

export const MIGRATIONS_DIR = join(import.meta.dirname, "..", "..", "migrations");

// Applies every backend/migrations/*.sql file not yet recorded in <schema>.schema_migrations, in
// file-name order, each in its own transaction. Safe to run repeatedly.
export async function migrate(sql: Sql, schema: string, dir = MIGRATIONS_DIR): Promise<string[]> {
  assertSchemaName(schema);
  await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await sql.unsafe(
    `CREATE TABLE IF NOT EXISTS ${schema}.schema_migrations (
       name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
  );
  const done = new Set(
    (await sql.unsafe(`SELECT name FROM ${schema}.schema_migrations`)).map((r) => String(r.name)),
  );
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const body = readFileSync(join(dir, file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL search_path TO ${schema}`);
      await tx.unsafe(body);
      await tx.unsafe(`INSERT INTO ${schema}.schema_migrations (name) VALUES ($1)`, [file]);
    });
    applied.push(file);
  }
  return applied;
}

export async function dropSchema(sql: Sql, schema: string): Promise<void> {
  assertSchemaName(schema);
  if (schema === "dataset" || schema === "public")
    throw new Error(`refusing to drop schema ${schema}`);
  await sql.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
}
