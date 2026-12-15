import { createHmac, randomInt } from "node:crypto";
import {
  BEAGLY_PROGRAM_ADDRESS,
  CREATE_PRIVATE_ROOM_DISCRIMINATOR,
  fetchAllMaybePlayerAccount,
  fetchMaybePlayerAccount,
  fetchMaybeRoom,
  findCardSetPda,
  findPlayerAccountPda,
  findRoomPda,
  getCreatePrivateRoomInstructionAsync,
  getCreatePrivateRoomInstructionDataDecoder,
  getJoinRoomInstructionAsync,
  getRoyaleCommitInstruction,
  getRoyaleCommitInstructionDataDecoder,
  JOIN_ROOM_DISCRIMINATOR,
  ROYALE_COMMIT_DISCRIMINATOR,
  type Room,
  RoomStatus,
  royaleCommitment,
} from "@beagly/client";
import type {
  CreatePrivateRoomResponse,
  RoomState,
  RoomSummary,
  RoomTxResponse,
  RoundPhase,
  Side,
} from "@beagly/shared";
import {
  type Address,
  address,
  createNoopSigner,
  type Instruction,
  type KeyPairSigner,
  type Rpc,
  type SolanaRpcApi,
} from "@solana/kit";
import type { Sql } from "../data/db.ts";
import { createLimiter } from "../relay/limiter.ts";
import { account, matchInstructions } from "../relay/quick.ts";
import { createSender } from "../relay/send.ts";
import { decodeRelayTx, RelayError } from "../relay/validate.ts";
import { chainClock } from "./clock.ts";
import { isPrivateRoomId } from "./schedule.ts";
import { nextDrawAt, type RoomStatusName } from "./step.ts";

export interface RoomLimits {
  perMinute: number;
  perIpPerMinute: number;
  privateMaxLeadSecs: number;
  privateMaxOpen: number;
  minRelayerLamports: bigint;
  maxPriorityLamports: bigint;
  maxComputeUnits: number;
  confirmTimeoutMs: number;
}

export const DEFAULT_ROOM_LIMITS: RoomLimits = {
  perMinute: 30,
  perIpPerMinute: 120,
  privateMaxLeadSecs: 3_600,
  privateMaxOpen: 50,
  minRelayerLamports: 50_000_000n,
  maxPriorityLamports: 10_000n,
  maxComputeUnits: 400_000,
  confirmTimeoutMs: 45_000,
};

export interface RoomsDeps {
  rpc: Rpc<SolanaRpcApi>;
  relayer: KeyPairSigner;
  dataset: Sql;
  game: Sql;
  codeSecret: Uint8Array;
  limits?: Partial<RoomLimits>;
  /** ROOM_REVIEW_SECS, for `RoomState.nextDrawAt`. */
  reviewSecs?: number;
  log?: (line: string) => void;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const HEX32 = /^[0-9a-f]{64}$/;

export const codeHash = (secret: Uint8Array, code: string) =>
  createHmac("sha256", secret).update(code.trim().toUpperCase()).digest("hex");

export const newRoomCode = () =>
  Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

const startsWith = (data: ArrayLike<number> | undefined, prefix: ArrayLike<number>) =>
  !!data && data.length >= prefix.length && Array.from(prefix).every((b, i) => data[i] === b);

const STATUS: Record<number, RoomSummary["status"]> = {
  [RoomStatus.Open]: "open",
  [RoomStatus.AwaitingDraw]: "running",
  [RoomStatus.Picking]: "running",
  [RoomStatus.Finished]: "finished",
  [RoomStatus.Cancelled]: "cancelled",
};

export const dbStatus = (s: RoomStatus) => STATUS[s] as RoomSummary["status"];

function phaseOf(r: Room, now: number): { phase: RoundPhase; endsAt: number | null } {
  switch (r.status) {
    case RoomStatus.Open:
      return { phase: "lobby", endsAt: Number(r.startTs) };
    case RoomStatus.AwaitingDraw:
      return { phase: "drawing", endsAt: null };
    case RoomStatus.Picking:
      return now < Number(r.pickDeadline)
        ? { phase: "picking", endsAt: Number(r.pickDeadline) }
        : { phase: "revealing", endsAt: Number(r.revealDeadline) };
    case RoomStatus.Finished:
      return { phase: "finished", endsAt: null };
    default:
      return { phase: "cancelled", endsAt: null };
  }
}

const bit = (mask: number, i: number) => ((mask >>> i) & 1) === 1;

export function createRooms(deps: RoomsDeps) {
  const limits = { ...DEFAULT_ROOM_LIMITS, ...deps.limits };
  const log = deps.log ?? ((l: string) => console.log(l));
  const { rpc } = deps;
  const relayer = deps.relayer.address;
  const programId = BEAGLY_PROGRAM_ADDRESS;
  const sender = createSender({
    rpc,
    payer: deps.relayer,
    confirmTimeoutMs: limits.confirmTimeoutMs,
    busyGiveUpMs: 8_000,
    minLamports: limits.minRelayerLamports,
    log: (l) => log(`rooms ${l}`),
  });
  const limiter = createLimiter({ max: limits.perMinute, windowMs: 60_000 });
  const ipLimiter = createLimiter({ max: limits.perIpPerMinute, windowMs: 60_000 });
  const locks = createLimiter({ max: 1, windowMs: 1 });
  const tooMany = () =>
    new RelayError(429, "rate_limited", "Too many requests. Slow down a little.");
  const noRoom = () => new RelayError(404, "no_room", "No such room.");
  if (deps.codeSecret.length < 32) throw new Error("the room code secret must be 32 bytes or more");
  const hashCode = (code: string) => codeHash(deps.codeSecret, code);

  let setsCache: { at: number; v: Promise<Map<Address, number>> } | null = null;
  const royaleSets = () => {
    if (!setsCache || Date.now() - setsCache.at > 60_000) {
      const v = (async () => {
        const rows = await deps.dataset`
          SELECT set_id FROM card_sets WHERE kind = 'royale' AND published_tx IS NOT NULL`;
        const m = new Map<Address, number>();
        for (const r of rows) m.set((await findCardSetPda(Number(r.set_id)))[0], Number(r.set_id));
        return m;
      })();
      setsCache = { at: Date.now(), v };
      v.catch(() => {
        setsCache = null;
      });
    }
    return setsCache.v;
  };

  const chainNow = async () => (await chainClock(rpc)).now;

  async function room(addr: Address): Promise<Room | null> {
    const r = await fetchMaybeRoom(rpc, addr, { commitment: "confirmed" });
    return r.exists && r.programAddress === programId ? r.data : null;
  }

  async function player(playerAccount: Address, signer: Address) {
    const p = await fetchMaybePlayerAccount(rpc, playerAccount, { commitment: "confirmed" });
    if (!p.exists || p.programAddress !== programId)
      throw new RelayError(403, "not_your_account", "No player account at this address.");
    const [pda] = await findPlayerAccountPda({ owner: p.data.owner });
    if (pda !== playerAccount || (signer !== p.data.owner && signer !== p.data.sessionKey))
      throw new RelayError(403, "not_your_account", "This key cannot play for this account.");
    return p.data;
  }

  async function recordJoin(roomAddr: Address, owner: Address, playerAccount: Address, tx: string) {
    await deps.game.begin(async (sql) => {
      await sql`
        INSERT INTO players (wallet, player_account) VALUES (${owner}, ${playerAccount})
        ON CONFLICT (wallet) DO UPDATE SET last_seen_at = now()`;
      await sql`
        INSERT INTO room_players (room_address, wallet, join_tx, joined_at)
        VALUES (${roomAddr}, ${owner}, ${tx}, ${Math.floor(Date.now() / 1000)})
        ON CONFLICT (room_address, wallet) DO UPDATE SET join_tx = coalesce(room_players.join_tx, excluded.join_tx)`;
    });
  }

  const decode = (wire: string) => decodeRelayTx(wire, relayer, { programId, ...limits });

  const parseAddress = (a: string): Address => {
    try {
      return address(a);
    } catch {
      throw noRoom();
    }
  };

  async function managed(roomAddr: Address) {
    const [row] = await deps.game`
      SELECT room_address, private, code_hash, set_id FROM rooms
      WHERE room_address = ${roomAddr} AND closed_at IS NULL`;
    if (!row) throw noRoom();
    return row;
  }

  async function createPrivate(wire: string, ip: string): Promise<CreatePrivateRoomResponse> {
    if (!ipLimiter.take(ip)) throw tooMany();
    const decoded = await decode(wire);
    const [create, join] = decoded.instructions;
    if (
      decoded.instructions.length !== 2 ||
      !create ||
      !join ||
      !startsWith(create.data, CREATE_PRIVATE_ROOM_DISCRIMINATOR) ||
      !startsWith(join.data, JOIN_ROOM_DISCRIMINATOR)
    )
      throw new RelayError(
        403,
        "unexpected_instruction",
        "Send create_private_room followed by join_room.",
      );
    const signer = account(create, 0);
    const playerAccount = account(create, 4);
    const cardSet = account(create, 5);
    if (!signer || !playerAccount || !cardSet)
      throw new RelayError(403, "unexpected_instruction", "Accounts are missing.");
    let args: { roomId: bigint; entry: bigint; startTs: bigint };
    try {
      args = getCreatePrivateRoomInstructionDataDecoder().decode(create.data as Uint8Array);
    } catch {
      throw new RelayError(400, "bad_tx", "This room request cannot be read.");
    }
    if (!isPrivateRoomId(args.roomId))
      throw new RelayError(403, "bad_room_id", "A private room id must be at least 2^63.");
    const setId = (await royaleSets()).get(cardSet);
    if (setId === undefined)
      throw new RelayError(403, "not_royale_set", "This card set is not a published Royale set.");
    const p = await player(playerAccount, signer);
    if (!limiter.take(playerAccount)) throw tooMany();
    const [roomAddr] = await findRoomPda({ roomId: args.roomId });
    const expected: Instruction[] = [
      await getCreatePrivateRoomInstructionAsync({
        signer: createNoopSigner(signer),
        payer: createNoopSigner(relayer),
        playerAccount,
        cardSet,
        room: roomAddr,
        roomId: args.roomId,
        entry: args.entry,
        startTs: args.startTs,
      }),
      await getJoinRoomInstructionAsync({
        signer: createNoopSigner(signer),
        playerAccount,
        room: roomAddr,
        cosigner: createNoopSigner(relayer),
      }),
    ];
    if (!matchInstructions(decoded.instructions, expected, relayer, decoded.signers))
      throw new RelayError(
        403,
        "unexpected_instruction",
        "This transaction is not a private room request.",
      );
    const now = await chainNow();
    if (Number(args.startTs) > now + limits.privateMaxLeadSecs)
      throw new RelayError(
        403,
        "bad_start",
        `A private room must start within ${Math.round(limits.privateMaxLeadSecs / 60)} minutes.`,
      );
    const lockKey = `create:${p.owner}`;
    if (!locks.lock(lockKey))
      throw new RelayError(409, "in_flight", "A room request is already on its way.");
    try {
      const [mine] = await deps.game`
        SELECT count(*)::int AS n FROM rooms
        WHERE private AND creator = ${p.owner} AND status = 'open' AND closed_at IS NULL`;
      if (Number(mine?.n ?? 0) > 0)
        throw new RelayError(429, "too_many_rooms", "You already have a private room waiting.");
      const [all] = await deps.game`
        SELECT count(*)::int AS n FROM rooms WHERE private AND status = 'open' AND closed_at IS NULL`;
      if (Number(all?.n ?? 0) >= limits.privateMaxOpen)
        throw new RelayError(
          429,
          "too_many_rooms",
          "Too many private rooms are waiting. Try later.",
        );
      let code = newRoomCode();
      for (let i = 0; i < 5; i++) {
        const [taken] = await deps.game`
          SELECT 1 FROM rooms WHERE code_hash = ${hashCode(code)} AND closed_at IS NULL`;
        if (!taken) break;
        code = newRoomCode();
      }
      const taken = () => new RelayError(409, "not_open", "This room id is taken.");
      if (await room(roomAddr)) throw taken();
      const inserted = await deps.game`
        INSERT INTO rooms (room_address, room_id, set_id, private, code_hash, creator, entry,
          max_players, rounds_max, pick_time_secs, starts_at, status)
        SELECT ${roomAddr}, ${args.roomId.toString()}, ${setId}, true, ${hashCode(code)}, ${p.owner},
          ${args.entry.toString()}, 16, 1, 1, ${Number(args.startTs)}, 'open'
        ON CONFLICT DO NOTHING
        RETURNING room_address`;
      if (inserted.length === 0) throw taken();
      let signature: string;
      try {
        signature = await sender.cosign(decoded.transaction, "create_private_room");
      } catch (e) {
        if (!(await room(roomAddr).catch(() => null)))
          await deps.game`DELETE FROM rooms WHERE room_address = ${roomAddr}`;
        if (e instanceof RelayError && e.message.includes("RoomIdOutOfRange"))
          throw new RelayError(403, "bad_room_id", "A private room id must be at least 2^63.");
        throw e;
      }
      const r = await room(roomAddr);
      if (r)
        await deps.game`
          UPDATE rooms SET max_players = ${r.maxPlayers}, rounds_max = ${r.roundsMax},
            pick_time_secs = ${Number(r.pickTimeSecs)}, create_tx = ${signature}
          WHERE room_address = ${roomAddr}`;
      await recordJoin(roomAddr, p.owner, playerAccount, signature);
      log(`rooms create_private_room ${roomAddr} by ${p.owner}: ${signature}`);
      return { room: roomAddr, code, signature };
    } finally {
      locks.unlock(lockKey);
    }
  }

  async function join(addr: string, wire: string, code: string | undefined, ip: string) {
    if (!ipLimiter.take(ip)) throw tooMany();
    const roomAddr = parseAddress(addr);
    const decoded = await decode(wire);
    const ix = decoded.instructions[0];
    if (decoded.instructions.length !== 1 || !ix || !startsWith(ix.data, JOIN_ROOM_DISCRIMINATOR))
      throw new RelayError(403, "unexpected_instruction", "Send join_room only.");
    const signer = account(ix, 0);
    const playerAccount = account(ix, 2);
    if (!signer || !playerAccount || account(ix, 3) !== roomAddr)
      throw new RelayError(403, "unexpected_instruction", "This join is for another room.");
    const row = await managed(roomAddr);
    if (
      row.private &&
      (!code || !CODE.test(code.trim().toUpperCase()) || hashCode(code) !== row.code_hash)
    )
      throw new RelayError(403, "wrong_code", "That room code is not right.");
    const p = await player(playerAccount, signer);
    if (!limiter.take(playerAccount)) throw tooMany();
    const expected = await getJoinRoomInstructionAsync({
      signer: createNoopSigner(signer),
      playerAccount,
      room: roomAddr,
      ...(row.private ? { cosigner: createNoopSigner(relayer) } : {}),
    });
    if (!matchInstructions(decoded.instructions, [expected], relayer, decoded.signers))
      throw new RelayError(403, "unexpected_instruction", "This transaction is not a room join.");
    const r = await room(roomAddr);
    if (!r || r.status !== RoomStatus.Open || (await chainNow()) >= Number(r.startTs))
      throw new RelayError(409, "not_open", "This room is not taking players.");
    const signature = await sender.cosign(decoded.transaction, "join_room");
    await recordJoin(roomAddr, p.owner, playerAccount, signature);
    log(`rooms join_room ${roomAddr} by ${p.owner}: ${signature}`);
    return { signature } satisfies RoomTxResponse;
  }

  async function pick(addr: string, wire: string, side: Side, salt: string, ip: string) {
    if (!ipLimiter.take(ip)) throw tooMany();
    const roomAddr = parseAddress(addr);
    if (!HEX32.test(salt)) throw new RelayError(400, "bad_tx", "salt must be 32 bytes of hex.");
    const decoded = await decode(wire);
    const ix = decoded.instructions[0];
    if (
      decoded.instructions.length !== 1 ||
      !ix ||
      !startsWith(ix.data, ROYALE_COMMIT_DISCRIMINATOR)
    )
      throw new RelayError(403, "unexpected_instruction", "Send royale_commit only.");
    const signer = account(ix, 0);
    const playerAccount = account(ix, 1);
    if (!signer || !playerAccount || account(ix, 2) !== roomAddr)
      throw new RelayError(403, "unexpected_instruction", "This pick is for another room.");
    await managed(roomAddr);
    await player(playerAccount, signer);
    if (!limiter.take(playerAccount)) throw tooMany();
    const { commitment } = getRoyaleCommitInstructionDataDecoder().decode(ix.data as Uint8Array);
    const expected = getRoyaleCommitInstruction({
      signer: createNoopSigner(signer),
      playerAccount,
      room: roomAddr,
      commitment,
    });
    if (!matchInstructions(decoded.instructions, [expected], relayer, decoded.signers))
      throw new RelayError(403, "unexpected_instruction", "This transaction is not a pick.");
    const r = await room(roomAddr);
    const index = r?.players.slice(0, r.playerCount).indexOf(playerAccount) ?? -1;
    if (
      !r ||
      r.status !== RoomStatus.Picking ||
      index < 0 ||
      !bit(r.alive, index) ||
      bit(r.committed, index) ||
      (await chainNow()) >= Number(r.pickDeadline)
    )
      throw new RelayError(409, "not_picking", "This room is not taking your pick now.");
    const sideCode = side === "RUG" ? 1 : 0;
    const want = royaleCommitment(
      r.drawId,
      playerAccount,
      sideCode,
      new Uint8Array(Buffer.from(salt, "hex")),
    );
    if (Buffer.compare(Buffer.from(want), Buffer.from(commitment as Uint8Array)) !== 0)
      throw new RelayError(
        403,
        "commitment_mismatch",
        "The sealed pick does not match this side and salt.",
      );
    const lockKey = `pick:${roomAddr}:${playerAccount}`;
    if (!locks.lock(lockKey))
      throw new RelayError(409, "in_flight", "This pick is already on its way.");
    try {
      await deps.game`
        INSERT INTO room_picks (room_address, draw_id, player_account, side, salt, commit_tx, created_at)
        VALUES (${roomAddr}, ${r.drawId.toString()}, ${playerAccount}, ${sideCode}, ${salt},
          ${"pending"}, ${Math.floor(Date.now() / 1000)})
        ON CONFLICT (room_address, draw_id, player_account)
        DO UPDATE SET side = excluded.side, salt = excluded.salt
        WHERE room_picks.commit_tx = 'pending'`;
      let signature: string;
      try {
        signature = await sender.cosign(decoded.transaction, "royale_commit");
      } catch (e) {
        await deps.game`
          DELETE FROM room_picks
          WHERE room_address = ${roomAddr} AND draw_id = ${r.drawId.toString()}
            AND player_account = ${playerAccount} AND commit_tx = 'pending'`;
        throw e;
      }
      await deps.game`
        UPDATE room_picks SET commit_tx = ${signature}
        WHERE room_address = ${roomAddr} AND draw_id = ${r.drawId.toString()}
          AND player_account = ${playerAccount}`;
      return { signature } satisfies RoomTxResponse;
    } finally {
      locks.unlock(lockKey);
    }
  }

  async function list(): Promise<RoomSummary[]> {
    const rows = await deps.game`
      SELECT r.room_address, r.set_id, r.entry, r.max_players, r.starts_at, r.status,
        (SELECT count(*) FROM room_players p WHERE p.room_address = r.room_address)::int AS players
      FROM rooms r
      WHERE NOT r.private AND r.status IN ('open', 'running') AND r.closed_at IS NULL
      ORDER BY r.starts_at, r.room_address
      LIMIT 100`;
    return rows.map((r) => ({
      address: r.room_address,
      setId: Number(r.set_id),
      entry: String(r.entry),
      players: Number(r.players),
      maxPlayers: Number(r.max_players),
      startsAt: Number(r.starts_at),
      status: r.status,
    }));
  }

  async function byCode(code: string): Promise<string> {
    if (!CODE.test(code.trim().toUpperCase())) throw noRoom();
    const [row] = await deps.game`
      SELECT room_address FROM rooms
      WHERE code_hash = ${hashCode(code)} AND private AND closed_at IS NULL`;
    if (!row) throw noRoom();
    return row.room_address as string;
  }

  const stateCache = new Map<string, { at: number; v: Promise<RoomState> }>();

  function state(addr: string, ttlMs = 1_000): Promise<RoomState> {
    const hit = stateCache.get(addr);
    if (hit && Date.now() - hit.at < ttlMs) return hit.v;
    const v = (async (): Promise<RoomState> => {
      const roomAddr = parseAddress(addr);
      const [row] = await deps.game`
        SELECT room_address, set_id, private FROM rooms WHERE room_address = ${roomAddr}`;
      if (!row) throw noRoom();
      const r = await room(roomAddr);
      if (!r) throw noRoom();
      const now = await chainNow();
      const players = r.players.slice(0, r.playerCount);
      const owners = new Map<string, string>();
      const known = await deps.game`
        SELECT wallet, player_account FROM players WHERE player_account = ANY(${players})`;
      for (const k of known) owners.set(k.player_account, k.wallet);
      const missing = players.filter((p) => !owners.has(p));
      if (missing.length > 0)
        for (const a of await fetchAllMaybePlayerAccount(rpc, missing))
          if (a.exists) owners.set(a.address, a.data.owner);
      const started = r.status !== RoomStatus.Open;
      return {
        address: roomAddr,
        setId: Number(row.set_id),
        entry: r.entry.toString(),
        players: players.map((p, i) => ({
          playerAccount: p,
          wallet: owners.get(p) ?? null,
          alive: started ? bit(r.alive, i) : true,
          committed: r.status === RoomStatus.Picking && bit(r.committed, i),
          revealed: r.status === RoomStatus.Picking && bit(r.revealed, i),
        })),
        maxPlayers: r.maxPlayers,
        startsAt: Number(r.startTs),
        status: dbStatus(r.status),
        private: r.private,
        roundsMax: r.roundsMax,
        round: r.round,
        ...phaseOf(r, now),
        drawId: r.drawId.toString(),
        pot: r.pot.toString(),
        share: r.status === RoomStatus.Finished ? r.share.toString() : "0",
        nextDrawAt: nextDrawAt(
          {
            status: RoomStatus[r.status] as RoomStatusName,
            round: r.round,
            deadline: Number(r.deadline),
            stuckTimeoutSecs: Number(r.stuckTimeoutSecs),
          },
          deps.reviewSecs ?? 0,
        ),
      };
    })();
    stateCache.set(addr, { at: Date.now(), v });
    v.catch(() => stateCache.delete(addr));
    if (stateCache.size > 5_000) stateCache.clear();
    return v;
  }

  const info = () => ({ relayer });

  return { info, list, byCode, state, createPrivate, join, pick };
}

export type Rooms = ReturnType<typeof createRooms>;
