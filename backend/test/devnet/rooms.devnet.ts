import { randomBytes } from "node:crypto";
import {
  createSessionKey,
  fetchConfig,
  fetchMaybeRoom,
  fetchPlayerAccount,
  findConfigPda,
  findPlayerAccountPda,
  findRoomPda,
  getClosePlayerAccountInstructionAsync,
  getCreatePrivateRoomInstructionAsync,
  getDepositWithSessionInstructions,
  getJoinRoomInstructionAsync,
  getRoyaleCommitInstruction,
  getWithdrawInstructionAsync,
  RoomStatus,
  randomSalt,
  royaleCommitment,
  sessionExpiry,
} from "@beagly/client";
import type { CreatePrivateRoomResponse, RoomsResponse } from "@beagly/shared";
import {
  type Address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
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
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { openDb } from "../../src/data/db.ts";
import { env } from "../../src/env.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { createRetryingRpc } from "../../src/relay/rpc.ts";
import { createSender } from "../../src/relay/send.ts";
import { chainClock } from "../../src/rooms/clock.ts";
import { createRooms, createRoomWorker, roomsApi } from "../../src/rooms/index.ts";
import { PRIVATE_ROOM_ID_MIN } from "../../src/rooms/schedule.ts";

const GAME = process.env.ROOMS_PROOF_SCHEMA ?? "game_devnet_rooms";
const PLAYERS = 3;
const ENTRY = 1_000_000n;
const DEPOSIT = 3_000_000n;
const PUBLIC = process.argv.includes("--public");

if (!env.DATABASE_URL || !env.RELAYER_SECRET_KEY || !env.FAUCET_SECRET_KEY)
  throw new Error("needs DATABASE_URL, RELAYER_SECRET_KEY and FAUCET_SECRET_KEY");
if (PUBLIC && !env.SCHEDULER_SECRET_KEY) throw new Error("--public needs SCHEDULER_SECRET_KEY");

const lines: string[] = [];
const log = (l: string) => {
  lines.push(l);
  console.error(`${new Date().toISOString().slice(11, 19)} ${l}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const rpc = createRetryingRpc(env.SOLANA_RPC_URL, 6);
const relayer = await createKeyPairSignerFromBytes(env.RELAYER_SECRET_KEY);
const faucet = await createKeyPairSignerFromBytes(env.FAUCET_SECRET_KEY);
const scheduler = env.SCHEDULER_SECRET_KEY
  ? await createKeyPairSignerFromBytes(env.SCHEDULER_SECRET_KEY)
  : undefined;
const dataset = openDb(env.DATASET_DATABASE_URL ?? env.DATABASE_URL, env.DATASET_SCHEMA, {
  readOnly: true,
});
const game = openDb(env.DATABASE_URL, GAME);
await migrateGame(game, GAME);
const sender = createSender({
  rpc,
  payer: relayer,
  confirmTimeoutMs: 60_000,
  minLamports: 0n,
  log,
});
const rooms = createRooms({
  rpc,
  relayer,
  dataset,
  game,
  codeSecret: env.ROOM_CODE_SECRET ?? randomBytes(32),
  log,
});
const app = roomsApi(rooms);
const newWorker = (withScheduler: boolean) =>
  createRoomWorker({
    rpc,
    relayer,
    ...(withScheduler && scheduler ? { scheduler } : {}),
    dataset,
    game,
    schedule: { everySecs: 60, entries: [ENTRY] },
    confirmTimeoutMs: 60_000,
    log,
  });
const worker = newWorker(false);

if (process.argv.includes("--drain")) {
  for (let i = 0; i < 600; i++) {
    const [open] = await game`SELECT count(*)::int AS n FROM rooms WHERE closed_at IS NULL`;
    if (Number(open?.n) === 0) break;
    await worker.tick();
    await sleep(2_000);
  }
  console.log(
    JSON.stringify(
      await game`SELECT room_address, status, closed_at FROM rooms ORDER BY created_at`,
      null,
      2,
    ),
  );
  process.exit(0);
}

const [royale] = await dataset`
  SELECT set_id FROM card_sets WHERE kind = 'royale' AND published_tx IS NOT NULL
  ORDER BY set_id DESC LIMIT 1`;
const setId = Number(royale?.set_id);
const config = (await fetchConfig(rpc, (await findConfigPda())[0])).data;
const { findCardSetPda } = await import("@beagly/client");
const [cardSet] = await findCardSetPda(setId);

interface P {
  label: string;
  owner: KeyPairSigner;
  session: KeyPairSigner;
  account: Address;
  ownerToken: Address;
}

async function wire(ixs: Instruction[]) {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const tx = await partiallySignTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(createNoopSigner(relayer.address), m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
    ),
  );
  return getBase64EncodedWireTransaction(tx);
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await app.request(path, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": "127.0.0.1" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as T;
  if (res.status !== 200)
    throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function newPlayer(label: string): Promise<P> {
  const owner = await generateKeyPairSigner();
  const { signer: session } = await createSessionKey();
  const [ownerToken] = await findAssociatedTokenPda({
    owner: owner.address,
    mint: config.mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const sig = await sender.sendOwn(
    [
      await getCreateAssociatedTokenIdempotentInstructionAsync({
        payer: relayer,
        owner: owner.address,
        mint: config.mint,
      }),
      getMintToInstruction({
        mint: config.mint,
        token: ownerToken,
        mintAuthority: faucet,
        amount: DEPOSIT,
      }),
    ],
    "mint",
  );
  log(`${label}: ${owner.address} minted 3 tUSDC: ${sig}`);
  const { now } = await chainClock(rpc);
  const dep = await sender.sendOwn(
    await getDepositWithSessionInstructions({
      owner,
      payer: relayer,
      mint: config.mint,
      ownerToken,
      amount: DEPOSIT,
      sessionKey: session.address,
      expiry: sessionExpiry(BigInt(now), 2),
      limit: DEPOSIT,
    }),
    "deposit",
  );
  log(`${label}: deposit + set_session: ${dep}`);
  const [account] = await findPlayerAccountPda({ owner: owner.address });
  return { label, owner, session, account, ownerToken };
}

const joinIx = (p: P, room: Address, cosign: boolean) =>
  getJoinRoomInstructionAsync({
    signer: p.session,
    playerAccount: p.account,
    room,
    ...(cosign ? { cosigner: createNoopSigner(relayer.address) } : {}),
  });

const players: P[] = [];
for (let i = 0; i < PLAYERS; i++) players.push(await newPlayer(`player ${i}`));

const targets: Address[] = [];
if (PUBLIC) {
  await newWorker(true).tick();
  const { rooms: list } = await call<RoomsResponse>("GET", "/v1/rooms");
  const room = list[0]?.address as Address;
  if (!room) throw new Error(`no public room scheduled:\n${lines.slice(-5).join("\n")}`);
  log(`public room ${room} starts at ${list[0]?.startsAt}`);
  for (const p of players) {
    const res = await call<{ signature: string }>("POST", `/v1/rooms/${room}/join`, {
      tx: await wire([await joinIx(p, room, false)]),
    });
    log(`${p.label} joined public room: ${res.signature}`);
  }
  targets.push(room);
} else {
  const a = players[0] as P;
  const roomId = PRIVATE_ROOM_ID_MIN + BigInt(Date.now());
  const [room] = await findRoomPda({ roomId });
  const { now } = await chainClock(rpc);
  const created = await call<CreatePrivateRoomResponse>("POST", "/v1/rooms/private", {
    tx: await wire([
      await getCreatePrivateRoomInstructionAsync({
        signer: a.session,
        payer: createNoopSigner(relayer.address),
        playerAccount: a.account,
        cardSet,
        room,
        roomId,
        entry: ENTRY,
        startTs: BigInt(now + 75),
      }),
      await joinIx(a, room, true),
    ]),
  });
  log(`private room ${room} code ${created.code}: create + join ${created.signature}`);
  for (const p of players.slice(1)) {
    const res = await call<{ signature: string }>("POST", `/v1/rooms/${room}/join`, {
      tx: await wire([await joinIx(p, room, true)]),
      code: created.code,
    });
    log(`${p.label} joined with the code: ${res.signature}`);
  }
  targets.push(room);
}

const room = targets[0] as Address;
const outcome = async (leaf: number) =>
  Number(
    (
      await dataset`SELECT outcome FROM card_set_leaves WHERE set_id = ${setId} AND leaf_index = ${leaf}`
    )[0]?.outcome,
  );
const picked = new Set<string>();
const deadline = Date.now() + 20 * 60_000;
while (Date.now() < deadline) {
  await worker.tick();
  const acc = await fetchMaybeRoom(rpc, room, { commitment: "confirmed" });
  if (!acc.exists) break;
  const r = acc.data;
  if (r.status === RoomStatus.Picking) {
    const truth = await outcome(r.card);
    const alive = r.players.slice(0, r.playerCount).map((_, i) => (r.alive >>> i) & 1);
    const aliveIdx = alive.flatMap((x, i) => (x ? [i] : []));
    const wrongOne = aliveIdx[aliveIdx.length - 1];
    for (const i of aliveIdx) {
      const key = `${r.drawId}:${i}`;
      if (picked.has(key) || (r.committed >>> i) & 1) continue;
      const p = players.find((x) => x.account === r.players[i]) as P;
      const side = (i === wrongOne && aliveIdx.length > 1 ? truth ^ 1 : truth) as 0 | 1;
      const salt = randomSalt();
      const res = await call<{ signature: string }>("POST", `/v1/rooms/${room}/pick`, {
        tx: await wire([
          getRoyaleCommitInstruction({
            signer: p.session,
            playerAccount: p.account,
            room,
            commitment: royaleCommitment(r.drawId, p.account, side, salt),
          }),
        ]),
        side: side === 1 ? "RUG" : "RUN",
        salt: Buffer.from(salt).toString("hex"),
      });
      picked.add(key);
      log(`${p.label} sealed pick round ${r.round + 1}: ${res.signature}`);
    }
  }
  await sleep(1_500);
}

for (const p of players) {
  const balance = (await fetchPlayerAccount(rpc, p.account, { commitment: "confirmed" })).data
    .balance;
  const ixs: Instruction[] = [];
  if (balance > 0n)
    ixs.push(
      await getWithdrawInstructionAsync({
        owner: p.owner,
        playerAccount: p.account,
        mint: config.mint,
        destination: p.ownerToken,
        poolToken: config.poolToken,
        amount: balance,
      }),
    );
  ixs.push(
    await getClosePlayerAccountInstructionAsync({
      owner: p.owner,
      playerAccount: p.account,
      rentPayer: relayer.address,
    }),
  );
  log(`${p.label}: balance ${balance}, withdraw + close: ${await sender.sendOwn(ixs, "cashout")}`);
}

const summary = {
  room,
  rooms:
    await game`SELECT room_address, private, status, entry::text, create_tx, finished_at, closed_at FROM rooms WHERE room_address = ${room}`,
  players:
    await game`SELECT wallet, join_tx, eliminated_round, payout::text FROM room_players WHERE room_address = ${room}`,
  rounds:
    await game`SELECT round, set_id, leaf_index, settle_tx, status FROM room_rounds WHERE room_address = ${room} ORDER BY round`,
  predictions:
    await game`SELECT wallet, round, side, outcome, correct, tx FROM predictions WHERE room_address = ${room} ORDER BY round, wallet`,
  revealed:
    await game`SELECT r.set_id, r.leaf_index, r.tx FROM revealed_leaves r JOIN room_rounds x ON x.set_id = r.set_id AND x.leaf_index = r.leaf_index WHERE x.room_address = ${room}`,
  txLog: lines.filter((l) => /: [1-9A-HJ-NP-Za-km-z]{80,90}$/.test(l)),
};
console.log(JSON.stringify(summary, null, 2));
await dataset.end();
await game.end();
process.exit(0);
