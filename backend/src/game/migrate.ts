import { join } from "node:path";
import type { Sql } from "../data/db.ts";
import { MIGRATIONS_DIR, migrate } from "../data/migrate.ts";

export const GAME_MIGRATIONS_DIR = join(MIGRATIONS_DIR, "game");

export const migrateGame = (sql: Sql, schema: string): Promise<string[]> =>
  migrate(sql, schema, GAME_MIGRATIONS_DIR);
