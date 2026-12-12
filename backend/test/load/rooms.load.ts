import { randomBytes } from "node:crypto";
import {
  CardSetKind,
  fetchRoom,
  findCardSetPda,
  findRoomPda,
  getCreatePrivateRoomInstructionAsync,
  getJoinRoomInstructionAsync,
  getPublishCardSetInstructionAsync,
  getRoyaleCommitInstruction,
  getSetRoyaleSettingsInstructionAsync,
  RoomStatus,
  randomSalt,
  royaleCommitment,
} from "@beagly/client";
import {
  appendTransactionMessageInstructions,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  type Instruction,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import {
  bootstrap,
  newPlayer,
  type Player,
  startEnv,
  USDC,
} from "../../../contract/tests-e2e/harness.ts";
import { openDb } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { createCardSet } from "../../src/data/sets.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { createRooms, createRoomWorker, roomsApi } from "../../src/rooms/index.ts";
import { PRIVATE_ROOM_ID_MIN } from "../../src/rooms/schedule.ts";
import { seedDataset } from "../integration/api-seed.ts";
import { DB_URL, haveProgram, PROGRAM_SO } from "../integration/relay-env.ts";

const N = Math.min(16, Number(process.env.ROOMS_LOAD_PLAYERS ?? 16));
const READS = Number(process.env.ROOMS_LOAD_READS ?? 500);
const ENTRY = 1n * USDC;

const stats = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]?.toFixed(0);
  return `p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${s[s.length - 1]?.toFixed(0)} ms`;
};

if (!haveProgram) {
  console.log(`not run: no program binary at ${PROGRAM_SO}`);
  process.exit(0);
}

const DS = "dataset_load_rooms";
const GS = "game_load_rooms";
const ds = openDb(DB_URL, DS);
const gs = openDb(DB_URL, GS);
await dropSchema(ds, DS);
await dropSchema(gs, GS);
await migrate(ds, DS);
await migrateGame(gs, GS);
await seedDataset(ds, 24);
const set = await createCardSet(
  { sql: ds, log: () => {} },
  { kind: "royale", size: 12, seed: "rooms-load", saltKeyHex: "55".repeat(32) },
);
const env = await startEnv();
try {
  const { admin } = await bootstrap(env, 1_000n * USDC);
  const [cardSet] = await findCardSetPda(set.setId);
  const pub = await env.send(
    [
      await getPublishCardSetInstructionAsync({
        admin: env.authority,
        cardSet,
        setId: set.setId,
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
          roundsMax: 1,
          allowedEntries: [ENTRY, 0n, 0n, 0n],
          maxPlayers: 16,
          feeBps: 200,
          minLeadSecs: 0n,
          maxLeadSecs: 3_600n,
          stuckTimeoutSecs: 300n,
        },
      }),
    ],
    admin,
  );
  await ds`UPDATE card_sets SET published_tx = ${pub.signature} WHERE set_id = ${set.setId}`;
  const rooms = createRooms({
    rpc: env.rpc,
    relayer: env.relayer,
    dataset: ds,
    game: gs,
    codeSecret: randomBytes(32),
    limits: { confirmTimeoutMs: 30_000, perIpPerMinute: 10_000 },
    log: () => {},
  });
  const app = roomsApi(rooms);
  const worker = createRoomWorker({
    rpc: env.rpc,
    relayer: env.relayer,
    dataset: ds,
    game: gs,
    log: () => {},
  });
  const relayer = createNoopSigner(env.relayer.address);
  const wire = async (ixs: Instruction[]) => {
    const { value: blockhash } = await env.rpc.getLatestBlockhash().send();
    return getBase64EncodedWireTransaction(
      await partiallySignTransactionMessageWithSigners(
        pipe(
          createTransactionMessage({ version: 0 }),
          (m) => setTransactionMessageFeePayerSigner(relayer, m),
          (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
          (m) => appendTransactionMessageInstructions(ixs, m),
        ),
      ),
    );
  };
  const post = async (path: string, body: unknown) => {
    const t = performance.now();
    const res = await app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "100.70.0.1" },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      body: (await res.json()) as Record<string, string>,
      ms: performance.now() - t,
    };
  };

  const players: Player[] = [];
  for (let i = 0; i < N; i++) players.push(await newPlayer(env, 5n * USDC, 5n * USDC, 5n * USDC));
  const [a, ...rest] = players as [Player, ...Player[]];
  const roomId = PRIVATE_ROOM_ID_MIN + 1n;
  const [room] = await findRoomPda({ roomId });
  const startTs = (await env.clock()).unixTimestamp + 120n;
  const created = await post("/v1/rooms/private", {
    tx: await wire([
      await getCreatePrivateRoomInstructionAsync({
        signer: a.session,
        payer: relayer,
        playerAccount: a.account,
        cardSet,
        room,
        roomId,
        entry: ENTRY,
        startTs,
      }),
      await getJoinRoomInstructionAsync({
        signer: a.session,
        playerAccount: a.account,
        room,
        cosigner: relayer,
      }),
    ]),
  });
  if (created.status !== 200) throw new Error(JSON.stringify(created.body));

  let t = performance.now();
  const joins = await Promise.all(
    await Promise.all(
      rest.map(async (p) => ({
        tx: await wire([
          await getJoinRoomInstructionAsync({
            signer: p.session,
            playerAccount: p.account,
            room,
            cosigner: relayer,
          }),
        ]),
        code: created.body.code,
      })),
    ).then((bodies) => bodies.map((b) => post(`/v1/rooms/${room}/join`, b))),
  );
  console.log(
    `join: ${joins.filter((j) => j.status === 200).length}/${joins.length} in ${(performance.now() - t).toFixed(0)} ms (${stats(joins.map((j) => j.ms))})`,
  );

  t = performance.now();
  const reads = await Promise.all(
    Array.from({ length: READS }, async () => {
      const s = performance.now();
      const res = await app.request(`/v1/rooms/${room}`);
      await res.arrayBuffer();
      return { status: res.status, ms: performance.now() - s };
    }),
  );
  console.log(
    `room state: ${reads.filter((r) => r.status === 200).length}/${READS} parallel reads in ${(performance.now() - t).toFixed(0)} ms (${stats(reads.map((r) => r.ms))})`,
  );

  await env.advanceTime(Number(startTs - (await env.clock()).unixTimestamp) + 1);
  for (
    let i = 0;
    i < 6 && (await fetchRoom(env.rpc, room)).data.status !== RoomStatus.Picking;
    i++
  ) {
    await worker.tick();
    await env.advanceSlots(3);
  }
  const r = (await fetchRoom(env.rpc, room)).data;
  const picks = await Promise.all(
    await Promise.all(
      players.map(async (p, i) => {
        const side = (i % 2) as 0 | 1;
        const salt = randomSalt();
        return {
          tx: await wire([
            getRoyaleCommitInstruction({
              signer: p.session,
              playerAccount: p.account,
              room,
              commitment: royaleCommitment(r.drawId, p.account, side, salt),
            }),
          ]),
          side: side ? "RUG" : "RUN",
          salt: Buffer.from(salt).toString("hex"),
        };
      }),
    ).then((bodies) => {
      t = performance.now();
      return bodies.map((b) => post(`/v1/rooms/${room}/pick`, b));
    }),
  );
  console.log(
    `pick: ${picks.filter((p) => p.status === 200).length}/${picks.length} in ${(performance.now() - t).toFixed(0)} ms (${stats(picks.map((p) => p.ms))})`,
  );
  t = performance.now();
  for (let i = 0; i < 10; i++) {
    const [row] = await gs`SELECT closed_at FROM rooms WHERE room_address = ${room}`;
    if (row?.closed_at) break;
    await worker.tick();
    await env.advanceSlots(3);
  }
  const [done] = await gs`SELECT status, closed_at FROM rooms WHERE room_address = ${room}`;
  const preds = await gs`SELECT count(*)::int AS n FROM predictions WHERE room_address = ${room}`;
  console.log(
    `worker: reveal ${N} picks + settle + ${N} claims + close in ${(performance.now() - t).toFixed(0)} ms; room ${done?.status}, closed ${Boolean(done?.closed_at)}, predictions ${preds[0]?.n}/${N}`,
  );
} finally {
  env.stop();
  await dropSchema(ds, DS);
  await dropSchema(gs, GS);
  await ds.end();
  await gs.end();
}
