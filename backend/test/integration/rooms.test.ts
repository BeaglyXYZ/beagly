import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
  CardSetKind,
  fetchMaybeRoom,
  fetchPlayerAccount,
  fetchRoom,
  findCardSetPda,
  findRoomPda,
  getAddAdminInstructionAsync,
  getCreatePrivateRoomInstructionAsync,
  getJoinRoomInstructionAsync,
  getPublishCardSetInstructionAsync,
  getRoyaleCommitInstruction,
  getRoyaleRevealPickInstruction,
  getSetRoyaleSettingsInstructionAsync,
  RoomStatus,
  randomSalt,
  royaleCommitment,
} from "@beagly/client";
import type {
  ApiError,
  CreatePrivateRoomResponse,
  RoomResponse,
  RoomsResponse,
  RoomTxResponse,
} from "@beagly/shared";
import {
  type Address,
  appendTransactionMessageInstructions,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  bootstrap,
  type Env,
  newPlayer,
  type Player,
  startEnv,
  USDC,
} from "../../../contract/tests-e2e/harness.ts";
import { cardApi, rpcChainReader } from "../../src/api/index.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { createCardSet } from "../../src/data/sets.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { createRooms, createRoomWorker, roomsApi } from "../../src/rooms/index.ts";
import { PRIVATE_ROOM_ID_MIN } from "../../src/rooms/schedule.ts";
import { seedDataset } from "./api-seed.ts";
import { DB_URL, haveProgram, PROGRAM_SO } from "./relay-env.ts";

const DS = "dataset_it_rooms";
const GS = "game_it_rooms";
const ENTRY = 1n * USDC;

describe("Battle Royale rooms on a surfnet running the Beagly program", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let env: Env;
  let ds: Sql;
  let gs: Sql;
  let setId: number;
  let cardSet: Address;
  let scheduler: KeyPairSigner;
  let rooms: ReturnType<typeof createRooms>;
  let worker: ReturnType<typeof createRoomWorker>;
  let app: ReturnType<typeof roomsApi>;
  let cards: ReturnType<typeof cardApi>;
  const logs: string[] = [];
  const ps: Player[] = [];
  let priv: CreatePrivateRoomResponse;
  let ipSeq = 0;

  const newWorker = () =>
    createRoomWorker({
      rpc: env.rpc,
      relayer: env.relayer,
      scheduler,
      dataset: ds,
      game: gs,
      schedule: { everySecs: 600, entries: [ENTRY] },
      confirmTimeoutMs: 20_000,
      log: (l) => logs.push(l),
    });

  async function wire(
    ixs: Instruction[],
    feePayer: Address = env.relayer.address,
    fakeBlockhash = false,
  ) {
    const { value: latest } = await env.rpc.getLatestBlockhash().send();
    const blockhash = fakeBlockhash
      ? {
          blockhash: (await generateKeyPairSigner()).address as unknown as typeof latest.blockhash,
          lastValidBlockHeight: latest.lastValidBlockHeight,
        }
      : latest;
    const tx = await partiallySignTransactionMessageWithSigners(
      pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(createNoopSigner(feePayer), m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
        (m) => appendTransactionMessageInstructions(ixs, m),
      ),
    );
    return getBase64EncodedWireTransaction(tx);
  }

  async function post<T>(path: string, body: unknown, ip?: string) {
    const res = await app.request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip ?? `100.65.${(++ipSeq >> 8) & 255}.${ipSeq & 255}`,
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as T };
  }

  const get = async <T>(a: { request: typeof app.request }, path: string) => {
    const res = await a.request(path, { headers: { "x-forwarded-for": "100.66.0.1" } });
    return { status: res.status, body: (await res.json()) as T };
  };

  const relayerSigner = () => createNoopSigner(env.relayer.address);

  async function createTx(
    p: Player,
    o: { roomId?: bigint; join?: boolean; extra?: Instruction[] } = {},
  ) {
    const roomId = o.roomId ?? PRIVATE_ROOM_ID_MIN + BigInt(Math.floor(Math.random() * 1e9));
    const [room] = await findRoomPda({ roomId });
    const startTs = (await env.clock()).unixTimestamp + 120n;
    const ixs: Instruction[] = [
      await getCreatePrivateRoomInstructionAsync({
        signer: p.session,
        payer: relayerSigner(),
        playerAccount: p.account,
        cardSet,
        room,
        roomId,
        entry: ENTRY,
        startTs,
      }),
    ];
    if (o.join !== false)
      ixs.push(
        await getJoinRoomInstructionAsync({
          signer: p.session,
          playerAccount: p.account,
          room,
          cosigner: relayerSigner(),
        }),
      );
    return { room, tx: await wire([...ixs, ...(o.extra ?? [])]) };
  }

  async function joinTx(
    p: Player,
    room: Address,
    o: { cosign?: boolean; signer?: KeyPairSigner } = {},
  ) {
    return wire([
      await getJoinRoomInstructionAsync({
        signer: o.signer ?? p.session,
        playerAccount: p.account,
        room,
        ...(o.cosign === false ? {} : { cosigner: relayerSigner() }),
      }),
    ]);
  }

  async function pickTx(
    p: Player,
    room: Address,
    side: 0 | 1,
    sealedSide: 0 | 1 = side,
    fakeBlockhash = false,
  ) {
    const r = (await fetchRoom(env.rpc, room, { commitment: "confirmed" })).data;
    const salt = randomSalt();
    const commitment = royaleCommitment(r.drawId, p.account, sealedSide, salt);
    const tx = await wire(
      [
        getRoyaleCommitInstruction({
          signer: p.session,
          playerAccount: p.account,
          room,
          commitment,
        }),
      ],
      env.relayer.address,
      fakeBlockhash,
    );
    return { tx, side: side === 1 ? "RUG" : "RUN", salt: Buffer.from(salt).toString("hex") };
  }

  const roomState = async (room: Address) =>
    (await fetchRoom(env.rpc, room, { commitment: "confirmed" })).data;

  const outcomeOf = async (leaf: number) =>
    Number(
      (
        await ds`SELECT outcome FROM card_set_leaves WHERE set_id = ${setId} AND leaf_index = ${leaf}`
      )[0]?.outcome,
    ) as 0 | 1;

  async function tickUntil(
    w: ReturnType<typeof createRoomWorker>,
    done: () => Promise<boolean>,
    n = 8,
  ) {
    for (let i = 0; i < n; i++) {
      if (await done()) return;
      await w.tick();
      await env.advanceSlots(3);
    }
    assert.ok(await done(), `not reached after ${n} ticks:\n${logs.slice(-12).join("\n")}`);
  }

  before(async () => {
    ds = openDb(DB_URL, DS);
    gs = openDb(DB_URL, GS);
    await dropSchema(ds, DS);
    await dropSchema(gs, GS);
    await migrate(ds, DS);
    await migrateGame(gs, GS);
    await seedDataset(ds, 24);
    const set = await createCardSet(
      { sql: ds, log: () => {} },
      { kind: "royale", size: 12, seed: "rooms-it", saltKeyHex: "44".repeat(32) },
    );
    setId = set.setId;
    env = await startEnv();
    const { admin } = await bootstrap(env, 1_000n * USDC);
    [cardSet] = await findCardSetPda(setId);
    const sent = await env.send(
      [
        await getPublishCardSetInstructionAsync({
          admin: env.authority,
          cardSet,
          setId,
          kind: CardSetKind.Royale,
          merkleRoot: new Uint8Array(Buffer.from(set.root, "hex")),
          leafCount: set.size,
          depth: set.depth,
          pRugBps: Math.floor((set.nRug * 10_000) / set.size),
          ruleVersion: 1,
          stake: 0n,
        }),
        await getSetRoyaleSettingsInstructionAsync({
          admin,
          params: {
            pickTimeSecs: 15n,
            revealTimeSecs: 15n,
            roundsMax: 3,
            allowedEntries: [ENTRY, 5n * USDC, 0n, 0n],
            maxPlayers: 4,
            feeBps: 200,
            minLeadSecs: 0n,
            maxLeadSecs: 3_600n,
            stuckTimeoutSecs: 300n,
          },
        }),
      ],
      admin,
    );
    await ds`UPDATE card_sets SET published_tx = ${sent.signature} WHERE set_id = ${setId}`;
    scheduler = await env.wallet();
    await env.send(
      [await getAddAdminInstructionAsync({ authority: env.authority, admin: scheduler.address })],
      env.authority,
    );
    rooms = createRooms({
      rpc: env.rpc,
      relayer: env.relayer,
      dataset: ds,
      game: gs,
      codeSecret: randomBytes(32),
      limits: { confirmTimeoutMs: 20_000, perMinute: 1_000 },
      log: (l) => logs.push(l),
    });
    worker = newWorker();
    app = roomsApi(rooms, { pollMs: 50 });
    cards = cardApi({
      dataset: ds,
      game: gs,
      chain: rpcChainReader(env.surfnet.rpcUrl, undefined, 0),
      programId: (await import("@beagly/client")).BEAGLY_PROGRAM_ADDRESS,
      practiceSetId: 999,
      dailySetId: 998,
    });
    for (let i = 0; i < 4; i++) ps.push(await newPlayer(env, 20n * USDC, 20n * USDC, 20n * USDC));
  });

  after(async () => {
    env?.stop();
    await dropSchema(ds, DS);
    await dropSchema(gs, GS);
    await ds.end();
    await gs.end();
  });

  test("the scheduler keeps one public room per entry on the schedule, rent paid by its key", async () => {
    await worker.tick();
    const list = await get<RoomsResponse>(app, "/v1/rooms");
    assert.equal(list.status, 200);
    assert.equal(list.body.rooms.length, 1, logs.join("\n"));
    const r = list.body.rooms[0];
    assert.equal(r?.entry, ENTRY.toString());
    assert.equal(r?.status, "open");
    assert.equal(r?.startsAt % 600, 0);
    const onchain = await roomState(r?.address as Address);
    assert.equal(onchain.rentPayer, scheduler.address);
    assert.equal(onchain.private, false);
    await worker.tick();
    assert.equal((await get<RoomsResponse>(app, "/v1/rooms")).body.rooms.length, 1);
  });

  test("a private room is created with its creator's join and found only by its code", async () => {
    const { room, tx } = await createTx(ps[0] as Player);
    const res = await post<CreatePrivateRoomResponse>("/v1/rooms/private", { tx });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    priv = res.body;
    assert.equal(priv.room, room);
    assert.match(priv.code, /^[A-HJ-NP-Z2-9]{6}$/);
    const list = await get<RoomsResponse>(app, "/v1/rooms");
    assert.ok(!list.body.rooms.some((x) => x.address === room));
    const byCode = await get<RoomResponse>(app, `/v1/rooms/code/${priv.code.toLowerCase()}`);
    assert.equal(byCode.status, 200);
    assert.equal(byCode.body.room.address, room);
    assert.equal(byCode.body.room.private, true);
    assert.deepEqual(
      byCode.body.room.players.map((p) => p.wallet),
      [ps[0]?.owner.address],
    );
    const [row] = await gs`SELECT code_hash FROM rooms WHERE room_address = ${room}`;
    assert.notEqual(row?.code_hash, priv.code);
    assert.notEqual(row?.code_hash, createHash("sha256").update(priv.code).digest("hex"));
    assert.equal((await get<ApiError>(app, "/v1/rooms/code/ZZZZZZ")).status, 404);
  });

  test("private room attacks: low room id, no join, a second room, an extra transfer, an id used by a closed room", async () => {
    const p = ps[1] as Player;
    const low = await createTx(p, { roomId: 77n });
    assert.equal(
      (await post<ApiError>("/v1/rooms/private", { tx: low.tx })).body.error.code,
      "bad_room_id",
    );
    const alone = await createTx(p, { join: false });
    assert.equal(
      (await post<ApiError>("/v1/rooms/private", { tx: alone.tx })).body.error.code,
      "unexpected_instruction",
    );
    const drain = await createTx(p, {
      extra: [
        getTransferSolInstruction({
          source: relayerSigner(),
          destination: p.owner.address,
          amount: 1_000_000n,
        }),
      ],
    });
    const d = await post<ApiError>("/v1/rooms/private", { tx: drain.tx });
    assert.equal(d.status, 403);
    assert.equal(d.body.error.code, "foreign_program");
    const again = await createTx(ps[0] as Player);
    const a = await post<ApiError>("/v1/rooms/private", { tx: again.tx });
    assert.equal(a.status, 429);
    assert.equal(a.body.error.code, "too_many_rooms");
    for (const t of [low, alone, drain, again])
      assert.equal((await fetchMaybeRoom(env.rpc, t.room)).exists, false);
    const oldId = PRIVATE_ROOM_ID_MIN + 424_242n;
    const [oldRoom] = await findRoomPda({ roomId: oldId });
    await gs`
      INSERT INTO rooms (room_address, room_id, set_id, private, code_hash, creator, entry,
        max_players, rounds_max, pick_time_secs, starts_at, status, finished_at, closed_at)
      VALUES (${oldRoom}, ${oldId.toString()}, ${setId}, true, ${"00".repeat(32)}, ${p.owner.address},
        ${ENTRY.toString()}, 4, 3, 15, 1, 'finished', 2, 2)`;
    await gs`
      INSERT INTO players (wallet, player_account) VALUES (${p.owner.address}, ${p.account})
      ON CONFLICT DO NOTHING`;
    await gs`
      INSERT INTO room_players (room_address, wallet, joined_at, payout)
      VALUES (${oldRoom}, ${p.owner.address}, 1, 0)`;
    const reuse = await createTx(p, { roomId: oldId });
    const ru = await post<ApiError>("/v1/rooms/private", { tx: reuse.tx });
    assert.equal(ru.status, 409, JSON.stringify(ru.body));
    const kept = await gs`SELECT closed_at FROM rooms WHERE room_address = ${oldRoom}`;
    assert.equal(Number(kept[0]?.closed_at), 2);
    assert.equal(
      (await gs`SELECT count(*)::int AS n FROM room_players WHERE room_address = ${oldRoom}`)[0]?.n,
      1,
    );
  });

  test("joining a private room needs its code and the relayer's co-signature, and only for your own account", async () => {
    const room = priv.room as Address;
    const b = ps[1] as Player;
    const noCode = await post<ApiError>(`/v1/rooms/${room}/join`, { tx: await joinTx(b, room) });
    assert.equal(noCode.body.error.code, "wrong_code");
    const wrong = await post<ApiError>(`/v1/rooms/${room}/join`, {
      tx: await joinTx(b, room),
      code: priv.code === "AAAAAA" ? "BBBBBB" : "AAAAAA",
    });
    assert.equal(wrong.body.error.code, "wrong_code");
    const uncosigned = await post<ApiError>(`/v1/rooms/${room}/join`, {
      tx: await joinTx(b, room, { cosign: false }),
      code: priv.code,
    });
    assert.equal(uncosigned.body.error.code, "unexpected_instruction");
    const thief = await post<ApiError>(`/v1/rooms/${room}/join`, {
      tx: await joinTx(b, room, { signer: (ps[3] as Player).session }),
      code: priv.code,
    });
    assert.equal(thief.status, 403);
    assert.equal(thief.body.error.code, "not_your_account");
    for (const p of [b, ps[2] as Player]) {
      const ok = await post<RoomTxResponse>(`/v1/rooms/${room}/join`, {
        tx: await joinTx(p, room),
        code: priv.code,
      });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
    }
    const s = await get<RoomResponse>(app, `/v1/rooms/${room}`);
    assert.equal(s.body.room.players.length, 3);
    assert.equal(s.body.room.pot, (3n * ENTRY).toString());
  });

  test("the worker starts, draws, reveals held picks, settles and records a round; the reveal opens only after", async () => {
    const room = priv.room as Address;
    const start = (await roomState(room)).startTs;
    const now = (await env.clock()).unixTimestamp;
    await env.advanceTime(Number(start - now) + 1);
    await tickUntil(worker, async () => (await roomState(room)).status === RoomStatus.Picking);
    const r = await roomState(room);
    const truth = await outcomeOf(r.card);
    const round = await get<{ phase: string; card: { leafIndex: number } | null }>(
      cards,
      `/v1/rooms/${room}/round`,
    );
    assert.equal(round.body.phase, "picking");
    assert.equal(round.body.card?.leafIndex, r.card);
    assert.equal((await get<ApiError>(cards, `/v1/reveal/${setId}/${r.card}`)).status, 403);

    const [a, b, c] = ps as [Player, Player, Player];
    const cheat = await pickTx(a, room, truth, (truth ^ 1) as 0 | 1);
    const ch = await post<ApiError>(`/v1/rooms/${room}/pick`, cheat);
    assert.equal(ch.body.error.code, "commitment_mismatch");
    for (const [p, side] of [
      [a, truth],
      [b, truth ^ 1],
      [c, truth],
    ] as const) {
      const res = await post<RoomTxResponse>(
        `/v1/rooms/${room}/pick`,
        await pickTx(p, room, side as 0 | 1),
      );
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    assert.equal((await gs`SELECT count(*)::int AS n FROM revealed_leaves`)[0]?.n, 0);
    await tickUntil(worker, async () => (await roomState(room)).round === 1);
    await worker.tick();
    const [rev] =
      await gs`SELECT tx FROM revealed_leaves WHERE set_id = ${setId} AND leaf_index = ${r.card}`;
    assert.ok(rev?.tx, logs.slice(-10).join("\n"));
    const [rr] =
      await gs`SELECT status, settle_tx FROM room_rounds WHERE room_address = ${room} AND round = 1`;
    assert.equal(rr?.status, "confirmed");
    assert.equal(rr?.settle_tx, rev?.tx);
    assert.equal((await get<unknown>(cards, `/v1/reveal/${setId}/${r.card}`)).status, 200);
    const preds = await gs`
      SELECT wallet, correct FROM predictions WHERE room_address = ${room} AND round = 1 ORDER BY wallet`;
    assert.equal(preds.length, 3);
    const [elim] = await gs`
      SELECT wallet FROM room_players WHERE room_address = ${room} AND eliminated_round = 1`;
    assert.equal(elim?.wallet, b.owner.address);
    assert.equal((await roomState(room)).alive, 0b101);
  });

  test("a fresh worker (restart) finishes the room from chain + DB: reveal, settle, claims, close", async () => {
    const room = priv.room as Address;
    const w2 = newWorker();
    await tickUntil(w2, async () => (await roomState(room)).status === RoomStatus.Picking);
    const r = await roomState(room);
    const truth = await outcomeOf(r.card);
    const [a, , c] = ps as [Player, Player, Player];
    assert.equal(
      (await post<ApiError>(`/v1/rooms/${room}/pick`, await pickTx(ps[1] as Player, room, truth)))
        .body.error.code,
      "not_picking",
    );
    await post(`/v1/rooms/${room}/pick`, await pickTx(a, room, truth));
    await post(`/v1/rooms/${room}/pick`, await pickTx(c, room, (truth ^ 1) as 0 | 1));
    const w3 = newWorker();
    await tickUntil(w3, async () => !(await fetchMaybeRoom(env.rpc, room)).exists, 12);
    const [row] =
      await gs`SELECT status, finished_at, closed_at FROM rooms WHERE room_address = ${room}`;
    assert.equal(row?.status, "finished");
    assert.ok(row?.finished_at && row?.closed_at);
    const pay = await gs`
      SELECT wallet, payout::text AS payout FROM room_players WHERE room_address = ${room} ORDER BY payout DESC`;
    const pot = 3n * ENTRY;
    const share = pot - (pot * 200n) / 10_000n;
    assert.deepEqual(
      pay.map((x) => [x.wallet, x.payout]),
      [[a.owner.address, share.toString()], ...pay.slice(1).map((x) => [x.wallet, "0"])],
    );
    const lb = await gs`
      SELECT wallet, pnl::text AS pnl FROM leaderboard WHERE mode = 'royale' AND wallet = ${a.owner.address}`;
    assert.equal(lb[0]?.pnl, (share - ENTRY).toString());
    assert.ok(logs.some((l) => l.includes("royale_claim")));
    assert.ok(logs.some((l) => l.includes("close_room")));
  });

  test("the lobby stream sends the room state at once", async () => {
    const list = await get<RoomsResponse>(app, "/v1/rooms");
    const addr = list.body.rooms[0]?.address as string;
    const res = await app.request(`/v1/rooms/${addr}/events`, {
      headers: { "x-forwarded-for": "100.67.0.1" },
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const reader = res.body?.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    assert.match(text, /event: room/);
    assert.match(text, new RegExp(addr));
    await reader.cancel();
  });

  test("a public room with one player is cancelled at its start, refunded and closed", async () => {
    const list = await get<RoomsResponse>(app, "/v1/rooms");
    const addr = list.body.rooms[0]?.address as Address;
    const d = ps[3] as Player;
    const cosigned = await post<ApiError>(`/v1/rooms/${addr}/join`, { tx: await joinTx(d, addr) });
    assert.equal(cosigned.body.error.code, "unexpected_instruction");
    const ok = await post<RoomTxResponse>(`/v1/rooms/${addr}/join`, {
      tx: await joinTx(d, addr, { cosign: false }),
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const start = (await roomState(addr)).startTs;
    const now = (await env.clock()).unixTimestamp;
    if (now <= start) await env.advanceTime(Number(start - now) + 1);
    await tickUntil(worker, async () => !(await fetchMaybeRoom(env.rpc, addr)).exists);
    const [row] = await gs`SELECT status, closed_at FROM rooms WHERE room_address = ${addr}`;
    assert.equal(row?.status, "cancelled");
    assert.ok(row?.closed_at);
    const [refund] =
      await gs`SELECT payout::text AS payout FROM room_players WHERE room_address = ${addr}`;
    assert.equal(refund?.payout, ENTRY.toString());
    assert.equal((await fetchPlayerAccount(env.rpc, d.account)).data.balance, 20n * USDC);
  });
  test("ATTACK: a failed relayed pick plus a different onchain commit cannot block the others' reveals", async () => {
    const [a, b, c] = ps as [Player, Player, Player];
    const { room, tx } = await createTx(b);
    const created = await post<CreatePrivateRoomResponse>("/v1/rooms/private", { tx });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    for (const p of [a, c]) {
      const j = await post<RoomTxResponse>(`/v1/rooms/${room}/join`, {
        tx: await joinTx(p, room),
        code: created.body.code,
      });
      assert.equal(j.status, 200, JSON.stringify(j.body));
    }
    const start = (await roomState(room)).startTs;
    const now = (await env.clock()).unixTimestamp;
    if (now <= start) await env.advanceTime(Number(start - now) + 1);
    await tickUntil(worker, async () => (await roomState(room)).status === RoomStatus.Picking);
    const r = await roomState(room);
    const truth = await outcomeOf(r.card);

    const failing = await post<ApiError>(
      `/v1/rooms/${room}/pick`,
      await pickTx(a, room, truth, truth, true),
    );
    assert.equal(failing.status, 422, JSON.stringify(failing.body));
    const left = await gs`
      SELECT 1 FROM room_picks WHERE room_address = ${room} AND player_account = ${a.account}`;
    assert.equal(left.length, 0, "a failed pick leaves no held salt");

    const salt = randomSalt();
    const payer = await env.wallet();
    await env.send(
      [
        getRoyaleCommitInstruction({
          signer: a.session,
          playerAccount: a.account,
          room,
          commitment: royaleCommitment(r.drawId, a.account, truth, salt),
        }),
      ],
      payer,
    );
    await gs`
      INSERT INTO room_picks (room_address, draw_id, player_account, side, salt, commit_tx, created_at)
      VALUES (${room}, ${r.drawId.toString()}, ${a.account}, ${truth ^ 1}, ${"ab".repeat(32)}, 'pending', 0)
      ON CONFLICT (room_address, draw_id, player_account)
      DO UPDATE SET side = excluded.side, salt = excluded.salt`;
    for (const p of [b, c]) {
      const res = await post<RoomTxResponse>(
        `/v1/rooms/${room}/pick`,
        await pickTx(p, room, truth),
      );
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    for (let i = 0; i < 3; i++) {
      await worker.tick();
      await env.advanceSlots(3);
    }
    const ib = r.players.indexOf(b.account);
    const ic = r.players.indexOf(c.account);
    assert.equal(
      (await roomState(room)).revealed & ((1 << ib) | (1 << ic)),
      (1 << ib) | (1 << ic),
      `honest picks still sealed:\n${logs.slice(-6).join("\n")}`,
    );
    const late = Number((await roomState(room)).revealDeadline - (await env.clock()).unixTimestamp);
    if (late > 2) await env.advanceTime(late - 2);
    await env.send(
      [
        getRoyaleRevealPickInstruction({
          room,
          index: r.players.indexOf(a.account),
          side: truth,
          salt,
        }),
      ],
      payer,
    );
    await tickUntil(worker, async () => (await roomState(room)).round === 1, 12);
    const after = await roomState(room);
    assert.equal(after.alive, 0b111, logs.slice(-12).join("\n"));
  });
});
