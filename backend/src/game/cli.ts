import { openDb } from "../data/db.ts";
import { env } from "../env.ts";
import { migrateGame } from "./migrate.ts";

const [cmd] = process.argv.slice(2);
if (cmd !== "migrate") throw new Error("usage: game cli migrate");
if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const sql = openDb(env.DATABASE_URL, env.GAME_SCHEMA);
try {
  const applied = await migrateGame(sql, env.GAME_SCHEMA);
  console.log(applied.length ? `applied: ${applied.join(", ")}` : "game schema up to date");
} finally {
  await sql.end();
}
