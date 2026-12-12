import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { GAME_MIGRATIONS_DIR, migrateGame } from "../../src/game/migrate.ts";

const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const schema = "game_it_schema";
const datasetSchema = "dataset_it_game_split";
let sql: Sql;

const W1 = "Wa11etAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const W2 = "Wa11etBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

before(async () => {
  sql = openDb(url, schema);
  await dropSchema(sql, schema);
  await dropSchema(sql, datasetSchema);
});
after(async () => {
  await dropSchema(sql, schema);
  await dropSchema(sql, datasetSchema);
  await sql.end();
});

test("game migrations apply from empty and re-running is a no-op", async () => {
  const first = await migrateGame(sql, schema);
  assert.ok(first.length >= 1);
  const rows = await sql`
    SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = ${schema}`;
  const names = new Set(rows.map((t) => String(t.table_name)));
  for (const t of [
    "players",
    "deals",
    "rooms",
    "room_players",
    "predictions",
    "revealed_leaves",
    "admin_log",
    "leaderboard",
    "schema_migrations",
  ])
    assert.ok(names.has(t), `${t} exists`);
  assert.deepEqual(await migrateGame(sql, schema), []);
});

test("dataset migrations never pick up the game migrations", async () => {
  const applied = await migrate(sql, datasetSchema);
  assert.ok(applied.length > 0);
  assert.ok(applied.every((f) => !f.includes("game")));
  assert.ok(GAME_MIGRATIONS_DIR.endsWith("game"));
});

test("no CoinGecko data or token identity lives in the game schema", async () => {
  const cols = await sql`
    SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = ${schema}`;
  const banned =
    /price|volume|fdv|reserve|liquidity|holder|symbol|name$|^name|mint|pool|token|launch|t0|features|snapshot|source|label/;
  const hits = cols
    .filter((c) => c.table_name !== "schema_migrations")
    .map((c) => `${c.table_name}.${c.column_name}`)
    .filter((n) => banned.test(n.split(".")[1] as string));
  assert.deepEqual(hits, []);
});

test("a private room needs a code hash and a public room has none", async () => {
  await sql`INSERT INTO players (wallet, player_account) VALUES (${W1}, ${`${W1}pa`})`;
  const room = (addr: string, priv: boolean, hash: string | null) => sql`
    INSERT INTO rooms (room_address, room_id, set_id, private, code_hash, creator, entry,
      max_players, rounds_max, pick_time_secs, starts_at, status)
    VALUES (${addr}, ${Math.floor(Math.random() * 1e9)}, 3, ${priv}, ${hash}, ${W1}, 5000000,
      8, 10, 15, 1765600000, 'open')`;
  await room("roomPublic", false, null);
  await room("roomPrivate", true, "a".repeat(64));
  await assert.rejects(room("roomBad1", true, null));
  await assert.rejects(room("roomBad2", false, "b".repeat(64)));
  await assert.rejects(room("roomBad3", true, "not-hex"));
});

test("one prediction per player per card, and the leaderboard sums them per day", async () => {
  await sql`INSERT INTO players (wallet, player_account) VALUES (${W2}, ${`${W2}pa`})`;
  await sql`
    INSERT INTO deals (deal_address, wallet, set_id, seq, stake, cards, expires_at)
    VALUES ('deal1', ${W2}, 2, 0, 1000000, '{4,9}', 1765690000)`;
  const day = 1765584000;
  const pick = (leaf: number, side: number, outcome: number, payout: string, at: number) => sql`
    INSERT INTO predictions (mode, wallet, set_id, leaf_index, side, outcome, stake, payout,
      deal_address, tx, settled_at)
    VALUES ('quick', ${W2}, 2, ${leaf}, ${side}, ${outcome}, 1000000, ${payout}, 'deal1',
      ${`tx${leaf}`}, ${at})`;
  await pick(4, 1, 1, "1940000", day + 10);
  await pick(9, 0, 1, "0", day + 20);
  await assert.rejects(pick(9, 1, 1, "1940000", day + 30));
  const rows = await sql`SELECT * FROM leaderboard WHERE wallet = ${W2}`;
  assert.equal(rows.length, 1);
  const r = rows[0] as Record<string, unknown>;
  assert.equal(r.mode, "quick");
  assert.equal((r.day as Date).toISOString().slice(0, 10), "2025-12-13");
  assert.equal(Number(r.predictions), 2);
  assert.equal(Number(r.correct), 1);
  assert.equal(String(r.pnl), "-60000");
});

test("a revealed leaf is recorded once, with its tx and time", async () => {
  const add = () =>
    sql`INSERT INTO revealed_leaves (set_id, leaf_index, revealed_at, tx)
        VALUES (2, 4, 1765584010, 'tx4')`;
  await add();
  await assert.rejects(add());
  await assert.rejects(
    sql`INSERT INTO revealed_leaves (set_id, leaf_index, revealed_at, tx) VALUES (2, 5, 1, NULL)`,
  );
});

test("admin_log is append-only", async () => {
  const [row] = await sql`
    INSERT INTO admin_log (admin_wallet, action, params, status)
    VALUES (${W1}, 'set_card_set_stake', '{"setId":2,"stake":"1000000"}', 'prepared')
    RETURNING id`;
  await sql`
    INSERT INTO admin_log (admin_wallet, action, params, status, tx)
    VALUES (${W1}, 'set_card_set_stake', '{"setId":2,"stake":"1000000"}', 'confirmed', 'sig1')`;
  await assert.rejects(sql`UPDATE admin_log SET status = 'failed' WHERE id = ${row?.id}`);
  await assert.rejects(sql`DELETE FROM admin_log WHERE id = ${row?.id}`);
  const [n] = await sql`SELECT count(*)::int AS n FROM admin_log`;
  assert.equal(n?.n, 2);
});

test("the leaderboard counts Royale prizes from room_players, on the day the room finished", async () => {
  const W3 = "Wa11etCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
  const W4 = "Wa11etDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD";
  await sql`INSERT INTO players (wallet, player_account)
            VALUES (${W3}, ${`${W3}pa`}), (${W4}, ${`${W4}pa`})`;
  const day = 1765670400;
  const room = (addr: string, status: string, finishedAt: number | null) => sql`
    INSERT INTO rooms (room_address, room_id, set_id, private, creator, entry, max_players,
      rounds_max, pick_time_secs, starts_at, status, finished_at)
    VALUES (${addr}, ${Math.floor(Math.random() * 1e9)}, 3, false, ${W3}, 5000000, 8, 10, 15,
      ${day}, ${status}, ${finishedAt})`;
  await room("roomDone", "finished", day + 600);
  await room("roomCancelled", "cancelled", null);
  await sql`INSERT INTO room_players (room_address, wallet, joined_at, eliminated_round, payout)
            VALUES ('roomDone', ${W3}, ${day}, NULL, 9800000),
                   ('roomDone', ${W4}, ${day}, 1, NULL),
                   ('roomCancelled', ${W3}, ${day}, NULL, 5000000)`;
  await sql`INSERT INTO predictions (mode, wallet, set_id, leaf_index, side, outcome, room_address,
              round, tx, settled_at)
            VALUES ('royale', ${W3}, 3, 7, 1, 1, 'roomDone', 1, 'txr1', ${day + 300}),
                   ('royale', ${W4}, 3, 7, 0, 1, 'roomDone', 1, 'txr2', ${day + 300})`;
  const rows = await sql`
    SELECT wallet, predictions, correct, pnl FROM leaderboard
    WHERE mode = 'royale' ORDER BY wallet`;
  assert.deepEqual(
    rows.map((r) => [r.wallet, Number(r.predictions), Number(r.correct), String(r.pnl)]),
    [
      [W3, 1, 1, "4800000"],
      [W4, 1, 0, "-5000000"],
    ],
  );
});
