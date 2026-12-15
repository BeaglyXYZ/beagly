import {
  BEAGLY_PROGRAM_ADDRESS,
  fetchAllMaybePlayerAccount,
  fetchAllMaybeRoom,
  fetchConfig,
  fetchRoyaleSettings,
  findCardSetPda,
  findConfigPda,
  findRoomPda,
  findRoyaleSettingsPda,
  getCancelRoomInstruction,
  getCloseRoomInstruction,
  getRoyaleClaimInstruction,
  getRoyaleDrawInstruction,
  getRoyaleRevealPickInstruction,
  getRoyaleSettleRoundInstructionAsync,
  getScheduleRoomInstructionAsync,
  getStartRoomInstruction,
  type Room,
  RoomStatus,
  royaleCommitment,
} from "@beagly/client";
import type { Address, Instruction, KeyPairSigner, Rpc, SolanaRpcApi } from "@solana/kit";
import type { Sql } from "../data/db.ts";
import { backoffMs, isRpcBusy } from "../relay/rpc.ts";
import { createSender } from "../relay/send.ts";
import { chainClock } from "./clock.ts";
import { roomsToSchedule } from "./schedule.ts";
import { dbStatus } from "./service.ts";
import { nextStep, type RoomStatusName, urgent } from "./step.ts";

export interface RoomWorkerDeps {
  /** Reads (clock, rooms, accounts). */
  rpc: Rpc<SolanaRpcApi>;
  /** Sends and confirms the worker's txs; defaults to `rpc`. */
  sendRpc?: Rpc<SolanaRpcApi>;
  relayer: KeyPairSigner;
  scheduler?: KeyPairSigner;
  dataset: Sql;
  game: Sql;
  schedule?: { everySecs: number; entries: bigint[] };
  /** Idle tick. */
  tickMs?: number;
  /** Tick while a room is live or about to start (see `urgent`), whatever `tickMs` is. */
  urgentTickMs?: number;
  /** Longest pause after rate-limited (429) ticks. */
  maxBackoffMs?: number;
  /** Pause after a settled round before the next draw (ROOM_REVIEW_SECS). */
  reviewSecs?: number;
  confirmTimeoutMs?: number;
  pendingRetrySecs?: number;
  log?: (line: string) => void;
}

const unhex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
const bit = (mask: number, i: number) => ((mask >>> i) & 1) === 1;
const CLAIMS_PER_TX = 8;
/** Longest 429 backoff while a room is urgent. */
const URGENT_MAX_BACKOFF_MS = 3_000;

/** A row younger than this whose room account is missing may still be confirming its create. */
export const GONE_GRACE_SECS = 120;

export function createRoomWorker(deps: RoomWorkerDeps) {
  const log = deps.log ?? ((l: string) => console.log(l));
  const { rpc, game } = deps;
  const programId = BEAGLY_PROGRAM_ADDRESS;
  const sender = createSender({
    rpc: deps.sendRpc ?? rpc,
    payer: deps.relayer,
    confirmTimeoutMs: deps.confirmTimeoutMs ?? 45_000,
    minLamports: 0n,
    log: (l) => log(`rooms ${l}`),
  });
  const busy = new Set<string>();
  const pendingRetry = deps.pendingRetrySecs ?? 60;

  let configCache: Promise<{ mint: Address; poolToken: Address; houseToken: Address }> | null =
    null;
  const config = () => {
    configCache ??= (async () => {
      const c = (await fetchConfig(rpc, (await findConfigPda())[0], { commitment: "confirmed" }))
        .data;
      return { mint: c.mint, poolToken: c.poolToken, houseToken: c.houseToken };
    })().catch((e) => {
      configCache = null;
      throw e;
    });
    return configCache;
  };

  const say = (roomAddr: string, what: string) => log(`rooms ${roomAddr} ${what}`);

  async function ensurePlayers(roomAddr: Address, r: Room) {
    const players = r.players.slice(0, r.playerCount);
    if (players.length === 0) return new Map<string, string>();
    const owners = new Map<string, string>();
    for (const k of await game`
      SELECT p.wallet, p.player_account FROM players p WHERE p.player_account = ANY(${players})`)
      owners.set(k.player_account, k.wallet);
    const missing = players.filter((p) => !owners.has(p));
    if (missing.length > 0)
      for (const a of await fetchAllMaybePlayerAccount(rpc, missing))
        if (a.exists) {
          owners.set(a.address, a.data.owner);
          await game`
            INSERT INTO players (wallet, player_account) VALUES (${a.data.owner}, ${a.address})
            ON CONFLICT DO NOTHING`;
        }
    const [{ n } = { n: 0 }] = await game`
      SELECT count(*)::int AS n FROM room_players WHERE room_address = ${roomAddr}`;
    if (Number(n) < players.length) {
      const now = Math.floor(Date.now() / 1000);
      for (const p of players) {
        const wallet = owners.get(p);
        if (wallet)
          await game`
            INSERT INTO room_players (room_address, wallet, joined_at)
            VALUES (${roomAddr}, ${wallet}, ${now}) ON CONFLICT DO NOTHING`;
      }
    }
    return owners;
  }

  async function syncStatus(roomAddr: Address, r: Room, now: number) {
    const status = dbStatus(r.status);
    if (r.status === RoomStatus.Finished) {
      await game.begin(async (sql) => {
        await sql`
          UPDATE rooms SET status = 'finished', finished_at = coalesce(finished_at, ${now})
          WHERE room_address = ${roomAddr} AND status <> 'finished'`;
        const owners = await sql`
          SELECT wallet, player_account FROM players
          WHERE player_account = ANY(${r.players.slice(0, r.playerCount)})`;
        const byAccount = new Map(owners.map((o) => [o.player_account, o.wallet]));
        for (const [i, p] of r.players.slice(0, r.playerCount).entries()) {
          const wallet = byAccount.get(p);
          if (!wallet) continue;
          const payout = bit(r.alive, i) ? r.share : 0n;
          await sql`
            UPDATE room_players SET payout = ${payout.toString()}
            WHERE room_address = ${roomAddr} AND wallet = ${wallet} AND payout IS NULL`;
        }
      });
      return;
    }
    if (r.status === RoomStatus.Cancelled) {
      await game.begin(async (sql) => {
        await sql`
          UPDATE rooms SET status = 'cancelled' WHERE room_address = ${roomAddr} AND status <> 'cancelled'`;
        await sql`
          UPDATE room_players SET payout = ${r.entry.toString()}
          WHERE room_address = ${roomAddr} AND payout IS NULL`;
      });
      return;
    }
    if (status === "running")
      await game`
        UPDATE rooms SET status = 'running', started_at = coalesce(started_at, ${now})
        WHERE room_address = ${roomAddr} AND status <> 'running'`;
  }

  async function settledBy(roomAddr: Address, since: number): Promise<string | null> {
    const sigs = await rpc
      .getSignaturesForAddress(roomAddr, { limit: 20, commitment: "confirmed" })
      .send();
    const ok = sigs.filter((x) => !x.err && Number(x.blockTime ?? 0) >= since - 5).reverse();
    return ok[0]?.signature ?? null;
  }

  async function finalizeRounds(roomAddr: Address, r: Room, now: number) {
    const pending = await game`
      SELECT round, set_id, leaf_index, alive, revealed, picks, settle_tx, sent_at
      FROM room_rounds WHERE room_address = ${roomAddr} AND status = 'pending' ORDER BY round`;
    for (const row of pending) {
      if (r.round < Number(row.round)) continue;
      const st = await sender.status(row.settle_tx);
      if (st === "unknown") continue;
      if (st === "failed") {
        const other = await settledBy(roomAddr, Number(row.sent_at));
        if (!other) continue;
        say(roomAddr, `round ${row.round} settled onchain by ${other}, not by our tx`);
        row.settle_tx = other;
      }
      const [leaf] = await deps.dataset`
        SELECT outcome FROM card_set_leaves WHERE set_id = ${row.set_id} AND leaf_index = ${row.leaf_index}`;
      const outcome = Number(leaf?.outcome);
      const alive = Number(row.alive);
      const revealed = Number(row.revealed);
      const picks = Number(row.picks);
      const right = alive & revealed & (outcome === 1 ? picks : ~picks);
      const owners = await game`
        SELECT wallet, player_account FROM players
        WHERE player_account = ANY(${r.players.slice(0, r.playerCount)})`;
      const byAccount = new Map(owners.map((o) => [o.player_account, o.wallet]));
      await game.begin(async (sql) => {
        for (const [i, p] of r.players.slice(0, r.playerCount).entries()) {
          const wallet = byAccount.get(p);
          if (!wallet || !bit(alive, i)) continue;
          if (bit(revealed, i))
            await sql`
              INSERT INTO predictions (mode, wallet, set_id, leaf_index, side, outcome, room_address,
                round, tx, settled_at)
              VALUES ('royale', ${wallet}, ${row.set_id}, ${row.leaf_index}, ${bit(picks, i) ? 1 : 0},
                ${outcome}, ${roomAddr}, ${row.round}, ${row.settle_tx}, ${now})
              ON CONFLICT (wallet, set_id, leaf_index) DO NOTHING`;
          if (right !== 0 && !bit(right, i))
            await sql`
              UPDATE room_players SET eliminated_round = ${row.round}
              WHERE room_address = ${roomAddr} AND wallet = ${wallet} AND eliminated_round IS NULL`;
        }
        await sql`
          INSERT INTO revealed_leaves (set_id, leaf_index, revealed_at, tx)
          VALUES (${row.set_id}, ${row.leaf_index}, ${now}, ${row.settle_tx})
          ON CONFLICT (set_id, leaf_index) DO NOTHING`;
        await sql`
          UPDATE room_rounds SET status = 'confirmed', settled_at = ${now}
          WHERE room_address = ${roomAddr} AND round = ${row.round}`;
      });
      say(
        roomAddr,
        `round ${row.round} recorded: leaf ${row.set_id}:${row.leaf_index}, right ${right.toString(2)}`,
      );
    }
  }

  async function settle(roomAddr: Address, r: Room, setId: number) {
    const round = r.round + 1;
    const [prev] = await game`
      SELECT settle_tx, sent_at, status FROM room_rounds
      WHERE room_address = ${roomAddr} AND round = ${round}`;
    if (
      prev?.status === "pending" &&
      Number(prev.sent_at) > Math.floor(Date.now() / 1000) - pendingRetry &&
      (await sender.status(prev.settle_tx)) === "unknown"
    )
      return;
    const [leaf] = await deps.dataset`
      SELECT outcome, meta_hash, salt, proof FROM card_set_leaves
      WHERE set_id = ${setId} AND leaf_index = ${r.card}`;
    if (!leaf) {
      say(roomAddr, `no proof for ${setId}:${r.card}; cannot settle`);
      return;
    }
    const c = await config();
    const ix = await getRoyaleSettleRoundInstructionAsync({
      room: roomAddr,
      cardSet: r.cardSet,
      mint: c.mint,
      poolToken: c.poolToken,
      houseToken: c.houseToken,
      outcome: Number(leaf.outcome),
      metaHash: unhex(leaf.meta_hash),
      salt: unhex(leaf.salt),
      proof: (leaf.proof as string[]).map(unhex),
    });
    const { tx, signature } = await sender.signOwn([ix]);
    await game`
      INSERT INTO room_rounds (room_address, round, set_id, leaf_index, alive, revealed, picks, settle_tx, status, sent_at)
      VALUES (${roomAddr}, ${round}, ${setId}, ${r.card}, ${r.alive}, ${r.revealed}, ${r.picks}, ${signature}, 'pending',
        ${Math.floor(Date.now() / 1000)})
      ON CONFLICT (room_address, round) DO UPDATE SET settle_tx = excluded.settle_tx, sent_at = excluded.sent_at,
        alive = excluded.alive, revealed = excluded.revealed, picks = excluded.picks
      WHERE room_rounds.status = 'pending'`;
    await sender.confirm(tx, "royale_settle_round");
    say(roomAddr, `royale_settle_round ${round}: ${signature}`);
  }

  async function act(
    roomAddr: Address,
    r: Room,
    setId: number,
    clock: { now: number; slot: bigint },
  ) {
    const held = await game`
      SELECT player_account, side, salt FROM room_picks
      WHERE room_address = ${roomAddr} AND draw_id = ${r.drawId.toString()}`;
    const players = r.players.slice(0, r.playerCount) as string[];
    const heldBy = new Map<number, { side: number; salt: string }>();
    for (const h of held) {
      const i = players.indexOf(h.player_account);
      if (i < 0) continue;
      const side = Number(h.side) as 0 | 1;
      const sealed = royaleCommitment(r.drawId, h.player_account as Address, side, unhex(h.salt));
      if (Buffer.compare(Buffer.from(sealed), Buffer.from(r.commits[i] as Uint8Array)) === 0)
        heldBy.set(i, { side, salt: h.salt });
    }
    const step = nextStep(
      {
        status: RoomStatus[r.status] as RoomStatusName,
        startTs: Number(r.startTs),
        deadline: Number(r.deadline),
        playerCount: r.playerCount,
        alive: r.alive,
        committed: r.committed,
        revealed: r.revealed,
        claimed: r.claimed,
        seedSlot: r.seedSlot,
        pickDeadline: Number(r.pickDeadline),
        revealDeadline: Number(r.revealDeadline),
        round: r.round,
        stuckTimeoutSecs: Number(r.stuckTimeoutSecs),
      },
      clock,
      [...heldBy.keys()],
      deps.reviewSecs ?? 0,
    );
    const send = async (ixs: Instruction[], label: string) => {
      const sig = await sender.sendOwn(ixs, label);
      say(roomAddr, `${label}: ${sig}`);
    };
    switch (step.kind) {
      case "wait":
        return;
      case "start":
        return send(
          [getStartRoomInstruction({ room: roomAddr, cardSet: r.cardSet })],
          "start_room",
        );
      case "cancel":
        return send([getCancelRoomInstruction({ room: roomAddr })], "cancel_room");
      case "draw":
        return send(
          [getRoyaleDrawInstruction({ room: roomAddr, cardSet: r.cardSet })],
          "royale_draw",
        );
      case "reveal": {
        const reveal = (index: number) => {
          const h = heldBy.get(index) as { side: number; salt: string };
          return getRoyaleRevealPickInstruction({
            room: roomAddr,
            index,
            side: h.side,
            salt: unhex(h.salt),
          });
        };
        try {
          return await send(
            step.indices.map(reveal),
            `royale_reveal_pick ${step.indices.join(",")}`,
          );
        } catch (e) {
          if (step.indices.length === 1) throw e;
          say(roomAddr, `reveal batch failed (${(e as Error).message}); one by one`);
        }
        for (const index of step.indices)
          await send([reveal(index)], `royale_reveal_pick ${index}`).catch((e: unknown) =>
            say(roomAddr, `royale_reveal_pick ${index} failed: ${(e as Error).message}`),
          );
        return;
      }
      case "settle":
        return settle(roomAddr, r, setId);
      case "claim":
        for (let i = 0; i < step.indices.length; i += CLAIMS_PER_TX)
          await send(
            step.indices
              .slice(i, i + CLAIMS_PER_TX)
              .map((j) =>
                getRoyaleClaimInstruction({ room: roomAddr, playerAccount: players[j] as Address }),
              ),
            `royale_claim ${step.indices.slice(i, i + CLAIMS_PER_TX).join(",")}`,
          );
        return;
      case "close":
        await send(
          [getCloseRoomInstruction({ room: roomAddr, rentPayer: r.rentPayer })],
          "close_room",
        );
        await game`
          UPDATE rooms SET closed_at = ${Math.floor(Date.now() / 1000)} WHERE room_address = ${roomAddr} AND closed_at IS NULL`;
        return;
    }
  }

  async function runRoom(
    roomAddr: Address,
    r: Room | null,
    setId: number,
    clock: { now: number; slot: bigint },
    ageSecs: number,
  ) {
    if (!r) {
      // The API inserts the row before the create tx confirms (up to ~45 s): not gone yet.
      if (ageSecs <= GONE_GRACE_SECS) return;
      await game`
        UPDATE rooms SET closed_at = ${Math.floor(Date.now() / 1000)} WHERE room_address = ${roomAddr} AND closed_at IS NULL`;
      say(roomAddr, "account gone, marked closed");
      return;
    }
    await ensurePlayers(roomAddr, r);
    const wall = Math.floor(Date.now() / 1000);
    await finalizeRounds(roomAddr, r, wall);
    await syncStatus(roomAddr, r, wall);
    await act(roomAddr, r, setId, clock);
  }

  let lastSchedule = 0;
  let schedulerOk: boolean | null = null;

  async function scheduleRooms(now: number) {
    const s = deps.scheduler;
    if (!s || !deps.schedule || Date.now() - lastSchedule < 30_000) return;
    lastSchedule = Date.now();
    const c = (await fetchConfig(rpc, (await findConfigPda())[0], { commitment: "confirmed" }))
      .data;
    const isAdmin = c.admins.slice(0, c.adminCount).includes(s.address);
    if (isAdmin !== schedulerOk) {
      log(
        `rooms scheduler ${s.address} ${isAdmin ? "is an admin: scheduling" : "is not an admin: scheduling off"}`,
      );
      schedulerOk = isAdmin;
    }
    if (!isAdmin) return;
    const p = (await fetchRoyaleSettings(rpc, (await findRoyaleSettingsPda())[0])).data.params;
    const [set] = await deps.dataset`
      SELECT set_id FROM card_sets WHERE kind = 'royale' AND published_tx IS NOT NULL
      ORDER BY set_id DESC LIMIT 1`;
    if (!set) return;
    const setId = Number(set.set_id);
    const upcoming = await game`
      SELECT entry, starts_at FROM rooms
      WHERE NOT private AND creator = ${s.address} AND status = 'open' AND closed_at IS NULL`;
    const plan = roomsToSchedule({
      now,
      everySecs: deps.schedule.everySecs,
      entries: deps.schedule.entries,
      settings: {
        allowedEntries: [...p.allowedEntries],
        minLeadSecs: Number(p.minLeadSecs),
        maxLeadSecs: Number(p.maxLeadSecs),
      },
      upcoming: upcoming.map((u) => ({ entry: BigInt(u.entry), startTs: Number(u.starts_at) })),
    });
    const [cardSet] = await findCardSetPda(setId);
    for (const item of plan) {
      const [roomAddr] = await findRoomPda({ roomId: item.roomId });
      await game`
        INSERT INTO rooms (room_address, room_id, set_id, private, creator, entry, max_players,
          rounds_max, pick_time_secs, starts_at, status)
        VALUES (${roomAddr}, ${item.roomId.toString()}, ${setId}, false, ${s.address},
          ${item.entry.toString()}, ${p.maxPlayers}, ${p.roundsMax}, ${Number(p.pickTimeSecs)},
          ${item.startTs}, 'open')
        ON CONFLICT DO NOTHING`;
      try {
        const { tx } = await sender.signOwn(
          [
            await getScheduleRoomInstructionAsync({
              admin: s,
              cardSet,
              roomId: item.roomId,
              entry: item.entry,
              startTs: item.startTs,
              private: false,
            }),
          ],
          s,
        );
        const sig = await sender.confirm(tx, "schedule_room");
        await game`UPDATE rooms SET create_tx = ${sig} WHERE room_address = ${roomAddr}`;
        say(roomAddr, `schedule_room entry ${item.entry} at ${item.startTs}: ${sig}`);
      } catch (e) {
        const a = (await fetchAllMaybeRoom(rpc, [roomAddr], { commitment: "confirmed" }))[0];
        const ours =
          a?.exists &&
          a.programAddress === programId &&
          !a.data.private &&
          a.data.creator === s.address &&
          a.data.roomId === item.roomId;
        if (!ours) {
          await game`DELETE FROM rooms WHERE room_address = ${roomAddr} AND create_tx IS NULL`;
          if (a?.exists) say(roomAddr, "schedule_room failed: the id is taken by another room");
        }
        throw e;
      }
    }
  }

  const tickMs = deps.tickMs ?? 5_000;
  const urgentTickMs = deps.urgentTickMs ?? 1_000;
  const maxBackoffMs = deps.maxBackoffMs ?? 30_000;
  let fast = false;
  let busyTicks = 0;
  /** A 429 hit by a room step or the scheduler since it was last read (not logged per room). */
  let limited: unknown = null;

  /** Reads the clock and every open room, and starts one step per room not already busy. */
  async function pass(): Promise<{ jobs: Promise<void>[] }> {
    const clock = await chainClock(rpc);
    const rows = await game`
      SELECT room_address, set_id, EXTRACT(EPOCH FROM now() - created_at)::int AS age
      FROM rooms WHERE closed_at IS NULL ORDER BY starts_at LIMIT 200`;
    const todo = rows.filter((r) => !busy.has(r.room_address));
    const jobs: Promise<void>[] = [];
    // A room still busy with a step (a confirm can take 45 s) keeps the fast tick: it was read
    // last time and may be mid-round.
    let hurry = todo.length < rows.length;
    for (let i = 0; i < todo.length; i += 100) {
      const chunk = todo.slice(i, i + 100);
      const accounts = await fetchAllMaybeRoom(
        rpc,
        chunk.map((r) => r.room_address as Address),
        { commitment: "confirmed" },
      );
      for (const [j, row] of chunk.entries()) {
        const a = accounts[j];
        const roomAddr = row.room_address as Address;
        const r = a?.exists && a.programAddress === programId ? a.data : null;
        const status = r ? (RoomStatus[r.status] as RoomStatusName) : null;
        if (r && status && urgent({ status, startTs: Number(r.startTs) }, clock.now)) hurry = true;
        busy.add(roomAddr);
        jobs.push(
          runRoom(roomAddr, r, Number(row.set_id), clock, Number(row.age))
            .catch((e: unknown) => {
              if (isRpcBusy(e)) limited = e;
              else say(roomAddr, `error: ${(e as Error).message}`);
            })
            .finally(() => busy.delete(roomAddr)),
        );
      }
    }
    fast = hurry;
    if (!busy.has("scheduler")) {
      busy.add("scheduler");
      jobs.push(
        scheduleRooms(clock.now)
          .catch((e: unknown) => {
            if (isRpcBusy(e)) limited = e;
            else log(`rooms scheduler error: ${(e as Error).message}`);
          })
          .finally(() => busy.delete("scheduler")),
      );
    }
    return { jobs };
  }

  /** One pass, awaiting every step it started; throws a 429 that any of them hit. */
  async function tick(): Promise<void> {
    await Promise.all((await pass()).jobs);
    const e = limited;
    limited = null;
    if (e) throw e;
  }

  /**
   * One pass for the loop. Steps run on (a slow confirm in one room never holds up another);
   * a 429 from the reads or from any step backs the loop off, logged on entry and recovery only.
   */
  async function runOnce(): Promise<void> {
    let rateLimited = false;
    try {
      await pass();
    } catch (e) {
      if (isRpcBusy(e)) rateLimited = true;
      else log(`rooms tick error: ${(e as Error).message}`);
    }
    if (limited) rateLimited = true;
    limited = null;
    if (rateLimited) {
      if (++busyTicks === 1)
        log(
          `rooms RPC rate limited (429), backing off up to ${maxBackoffMs / 1000}s between ticks`,
        );
      return;
    }
    if (busyTicks > 0) log(`rooms RPC recovered after ${busyTicks} rate-limited tick(s)`);
    busyTicks = 0;
  }

  /**
   * Pause before the next tick. With an urgent room the 429 backoff stays within
   * URGENT_MAX_BACKOFF_MS: an unrevealed pick counts as wrong once the 15 s reveal window closes,
   * so a long pause would eliminate players over an RPC blip.
   */
  const nextDelayMs = () => {
    if (fast)
      return busyTicks > 0
        ? backoffMs(urgentTickMs, busyTicks, Math.max(urgentTickMs, URGENT_MAX_BACKOFF_MS))
        : urgentTickMs;
    return busyTicks > 0 ? backoffMs(tickMs, busyTicks, maxBackoffMs) : tickMs;
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  return {
    tick,
    runOnce,
    nextDelayMs,
    start() {
      if (running) return;
      running = true;
      log(`rooms worker on, tick ${tickMs} ms idle, ${urgentTickMs} ms near a deadline`);
      const loop = async () => {
        await runOnce();
        if (running) timer = setTimeout(loop, nextDelayMs());
      };
      void loop();
    },
    stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
