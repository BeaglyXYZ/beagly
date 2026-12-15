import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { LeaderboardResponse, ProgressResponse } from "@beagly/shared";
import { generateKeyPairSigner } from "@solana/kit";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema } from "../../src/data/migrate.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { createProgress, progressApi } from "../../src/progress/index.ts";

const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const GS = "game_it_progress";
const DAY = 86_400;
const TODAY = Date.UTC(2026, 11, 13) / 1000;
const YESTERDAY = TODAY - DAY;
const STAKE = 1_000_000n;
const WIN = 1_970_000n;

describe("progress and leaderboard from recorded results", () => {
  let gs: Sql;
  let app: ReturnType<typeof progressApi>;
  let alice: string;
  let bob: string;
  let carol: string;
  let leaf = 0;

  const get = async <T>(path: string, ip = "100.90.0.1") => {
    const res = await app.request(path, { headers: { "x-forwarded-for": ip } });
    return { status: res.status, body: (await res.json()) as T & { error?: { code: string } } };
  };

  async function quick(wallet: string, right: boolean, at: number) {
    const deal = `deal-${wallet.slice(0, 8)}-${at}`;
    await gs`
      INSERT INTO deals (deal_address, wallet, set_id, seq, stake)
      VALUES (${deal}, ${wallet}, 1, ${at}, ${STAKE.toString()})`;
    await gs`
      INSERT INTO predictions (mode, wallet, set_id, leaf_index, side, outcome, stake, payout,
        deal_address, tx, settled_at)
      VALUES ('quick', ${wallet}, 1, ${leaf++}, 1, ${right ? 1 : 0}, ${STAKE.toString()},
        ${(right ? WIN : 0n).toString()}, ${deal}, 'tx', ${at})`;
  }

  async function room(
    address: string,
    finishedAt: number,
    seats: { wallet: string; picks: boolean[]; payout: bigint }[],
  ) {
    await gs`
      INSERT INTO rooms (room_address, room_id, set_id, private, creator, entry, max_players,
        rounds_max, pick_time_secs, starts_at, status, finished_at)
      VALUES (${address}, ${finishedAt}, 2, false, 'scheduler', ${STAKE.toString()}, 16, 10, 15,
        ${finishedAt - 600}, 'finished', ${finishedAt})`;
    for (const s of seats) {
      await gs`
        INSERT INTO room_players (room_address, wallet, joined_at, payout)
        VALUES (${address}, ${s.wallet}, ${finishedAt - 700}, ${s.payout.toString()})`;
      for (const [i, right] of s.picks.entries())
        await gs`
          INSERT INTO predictions (mode, wallet, set_id, leaf_index, side, outcome, room_address,
            round, tx, settled_at)
          VALUES ('royale', ${s.wallet}, 2, ${leaf++}, 1, ${right ? 1 : 0}, ${address}, ${i + 1},
            'tx', ${finishedAt - 60 + i})`;
    }
  }

  before(async () => {
    gs = openDb(url, GS);
    await dropSchema(gs, GS);
    await migrateGame(gs, GS);
    [alice, bob, carol] = (await Promise.all(
      [1, 2, 3].map(async () => (await generateKeyPairSigner()).address as string),
    )) as [string, string, string];
    for (const w of [alice, bob, carol])
      await gs`INSERT INTO players (wallet, player_account) VALUES (${w}, ${`pa-${w}`})`;
    for (let i = 0; i < 5; i++) await quick(bob, true, YESTERDAY + 100 + i);
    await quick(alice, true, TODAY + 100);
    await quick(alice, true, TODAY + 101);
    await quick(alice, false, TODAY + 102);
    await quick(alice, true, TODAY + 103);
    await room("room-1", TODAY + 3_600, [
      { wallet: alice, picks: [true, true], payout: 2_940_000n },
      { wallet: bob, picks: [true, false], payout: 0n },
    ]);
    app = progressApi(createProgress({ game: gs, now: () => TODAY + 7_200 }));
  });

  after(async () => {
    await dropSchema(gs, GS);
    await gs.end();
  });

  test("all-time leaderboard: points = right picks, then PnL; Quick and Royale together", async () => {
    const r = await get<LeaderboardResponse>("/v1/leaderboard?period=all");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(
      r.body.rows.map((x) => [x.rank, x.wallet, x.points, x.predictions, x.correct, x.pnl]),
      [
        [1, bob, 6, 7, 6, "3850000"],
        [2, alice, 5, 6, 5, "3850000"],
      ],
    );
    assert.equal(r.body.rows[1]?.accuracy, 0.8333);
  });

  test("daily leaderboard counts only that UTC day; today by default", async () => {
    const today = await get<LeaderboardResponse>("/v1/leaderboard?period=day");
    assert.equal(today.body.day, "2026-12-13");
    assert.deepEqual(
      today.body.rows.map((x) => [x.wallet, x.points, x.pnl]),
      [
        [alice, 5, "3850000"],
        [bob, 1, "-1000000"],
      ],
    );
    const before = await get<LeaderboardResponse>("/v1/leaderboard?period=day&day=2026-12-12");
    assert.deepEqual(
      before.body.rows.map((x) => [x.wallet, x.points, x.pnl]),
      [[bob, 5, "4850000"]],
    );
  });

  test("one mode at a time", async () => {
    const q = await get<LeaderboardResponse>("/v1/leaderboard?period=all&mode=quick");
    assert.deepEqual(
      q.body.rows.map((x) => [x.wallet, x.points]),
      [
        [bob, 5],
        [alice, 3],
      ],
    );
    const r = await get<LeaderboardResponse>("/v1/leaderboard?period=all&mode=royale");
    assert.deepEqual(
      r.body.rows.map((x) => [x.wallet, x.points, x.pnl]),
      [
        [alice, 2, "1940000"],
        [bob, 1, "-1000000"],
      ],
    );
  });

  test("a player's progress: points, streaks, accuracy, PnL, rooms, rank", async () => {
    const a = await get<ProgressResponse>(`/v1/players/${alice}/progress`);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(a.body.allTime, {
      points: 5,
      predictions: 6,
      correct: 5,
      accuracy: 0.8333,
      pnl: "3850000",
    });
    assert.deepEqual(a.body.today, a.body.allTime);
    assert.deepEqual(a.body.streak, { current: 3, best: 3 });
    assert.deepEqual(a.body.rooms, { played: 1, won: 1 });
    assert.equal(a.body.rank, 2);
    assert.equal(a.body.modes.quick.points, 3);
    assert.equal(a.body.modes.royale.pnl, "1940000");

    const b = await get<ProgressResponse>(`/v1/players/${bob}/progress`);
    assert.deepEqual(b.body.streak, { current: 0, best: 6 });
    assert.equal(b.body.rank, 1);
    assert.equal(b.body.today.points, 1);
    assert.deepEqual(b.body.rooms, { played: 1, won: 0 });
  });

  test("a wallet with nothing recorded gets zeros and no rank; a bad wallet or query is refused", async () => {
    const c = await get<ProgressResponse>(`/v1/players/${carol}/progress`);
    assert.equal(c.status, 200);
    assert.equal(c.body.allTime.points, 0);
    assert.equal(c.body.allTime.accuracy, null);
    assert.equal(c.body.rank, null);
    assert.equal((await get(`/v1/players/not-a-wallet/progress`)).status, 400);
    assert.equal((await get("/v1/leaderboard?period=week")).status, 400);
    assert.equal((await get("/v1/leaderboard?period=day&day=13-12-2026")).status, 400);
    for (const day of ["2026-02-31", "2026-04-31", "2026-13-01", "2026-00-10"]) {
      const r = await get(`/v1/leaderboard?period=day&day=${day}`);
      assert.equal(r.status, 400, `${day}: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await get("/v1/leaderboard?period=day&day=2028-02-29")).status, 200);
    assert.equal((await get("/v1/leaderboard?mode=practice")).status, 400);
    const top1 = await get<LeaderboardResponse>("/v1/leaderboard?period=all&limit=1");
    assert.equal(top1.body.rows.length, 1);
  });
  test("a room where every player survives and splits the pot is a draw, not a win", async () => {
    const [x, y] = (await Promise.all(
      [1, 2].map(async () => (await generateKeyPairSigner()).address as string),
    )) as [string, string];
    for (const w of [x, y])
      await gs`INSERT INTO players (wallet, player_account) VALUES (${w}, ${`pa-${w}`})`;
    const split = (STAKE * 2n * 98n) / 100n / 2n;
    await room("room-draw", TODAY + 3_700, [
      { wallet: x, picks: [], payout: split },
      { wallet: y, picks: [], payout: split },
    ]);
    const r = await get<ProgressResponse>(`/v1/players/${x}/progress`);
    assert.deepEqual(r.body.rooms, { played: 1, won: 0 });
  });
});
