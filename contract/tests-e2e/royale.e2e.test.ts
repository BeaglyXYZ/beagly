import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  BEAGLY_ERROR__COSIGNER_REQUIRED,
  BEAGLY_ERROR__ROOM_ID_OUT_OF_RANGE,
  CardSetKind,
  fetchMaybeRoom,
  fetchPlayerAccount,
  fetchRoom,
  findRoomPda,
  getCancelRoomInstruction,
  getCloseRoomInstruction,
  getCreatePrivateRoomInstructionAsync,
  getJoinRoomInstructionAsync,
  getRoyaleClaimInstruction,
  getRoyaleCommitInstruction,
  getRoyaleDrawInstruction,
  getRoyaleRevealPickInstruction,
  getRoyaleSettleRoundInstructionAsync,
  getScheduleRoomInstructionAsync,
  getSetRoyaleSettingsInstructionAsync,
  getStartRoomInstruction,
  isSet,
  PRIVATE_ROOM_ID_MIN,
  RoomStatus,
  randomSalt,
  royaleCommitment,
} from "@beagly/client";
import type { Address, KeyPairSigner } from "@solana/kit";
import {
  bootstrap,
  type Env,
  expectProgramError,
  newPlayer,
  type Player,
  publish,
  startEnv,
  type TestSet,
  testSetWithRugs,
  USDC,
} from "./harness.ts";

let env: Env;
let admin: KeyPairSigner;
let set: TestSet;
let cardSet: Address;

before(async () => {
  env = await startEnv();
  ({ admin } = await bootstrap(env));
  set = testSetWithRugs(3, 100, 60, 7);
  cardSet = await publish(env, env.authority, set, CardSetKind.Royale);
  await env.send(
    [
      await getSetRoyaleSettingsInstructionAsync({
        admin,
        params: {
          pickTimeSecs: 15n,
          revealTimeSecs: 15n,
          roundsMax: 3,
          allowedEntries: [5n * USDC, 10n * USDC, 0n, 0n],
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
});
after(() => env.stop());

const room = async (roomId: bigint) => (await findRoomPda({ roomId }))[0];
const balance = async (p: Player) => (await fetchPlayerAccount(env.rpc, p.account)).data.balance;

/** Session key joins; the relayer pays and co-signs (private rooms need the co-signature). */
async function join(p: Player, roomId: bigint) {
  await env.send(
    [
      await getJoinRoomInstructionAsync({
        signer: p.session,
        playerAccount: p.account,
        room: await room(roomId),
        cosigner: env.relayer,
      }),
    ],
    env.relayer,
  );
}

/** Waits for the start time, starts the room and draws the first card (all permissionless). */
async function startAndDraw(roomId: bigint) {
  const r = await room(roomId);
  const { startTs } = (await fetchRoom(env.rpc, r)).data;
  const now = (await env.clock()).unixTimestamp;
  if (now < startTs) await env.advanceTime(Number(startTs - now));
  await env.send([getStartRoomInstruction({ room: r, cardSet })], env.relayer);
  await env.advanceSlots(3);
  await env.send([getRoyaleDrawInstruction({ room: r, cardSet })], env.relayer);
}

type Pick = "right" | "wrong";

/** Sealed commits by each alive player's session key, public reveals, then the settle. */
async function playRound(roomId: bigint, players: Player[], picks: Pick[]) {
  const r = await room(roomId);
  const state = (await fetchRoom(env.rpc, r)).data;
  assert.equal(state.status, RoomStatus.Picking);
  const truth = set.outcomes[state.card] as 0 | 1;
  const revealed: { index: number; side: 0 | 1; salt: Uint8Array }[] = [];
  for (const [index, p] of players.entries()) {
    if (!isSet(state.alive, index)) continue;
    const side = (picks[index] === "right" ? truth : truth ^ 1) as 0 | 1;
    const salt = randomSalt();
    const commitment = royaleCommitment(state.drawId, p.account, side, salt);
    await env.send(
      [
        getRoyaleCommitInstruction({
          signer: p.session,
          playerAccount: p.account,
          room: r,
          commitment,
        }),
      ],
      env.relayer,
    );
    revealed.push({ index, side, salt });
  }
  for (const { index, side, salt } of revealed) {
    await env.send([getRoyaleRevealPickInstruction({ room: r, index, side, salt })], env.relayer);
  }
  const sent = await env.send(
    [
      await getRoyaleSettleRoundInstructionAsync({
        room: r,
        cardSet,
        mint: env.mint,
        poolToken: env.poolToken,
        houseToken: env.houseToken,
        ...set.reveal(state.card),
      }),
    ],
    env.relayer,
  );
  if ((await fetchRoom(env.rpc, r)).data.status === RoomStatus.AwaitingDraw) {
    await env.advanceSlots(3);
    await env.send([getRoyaleDrawInstruction({ room: r, cardSet })], env.relayer);
  }
  return sent;
}

test("four players play to a single survivor who takes the pot minus the fee", async () => {
  const roomId = 1n;
  const start = (await env.clock()).unixTimestamp + 60n;
  await env.send(
    [
      await getScheduleRoomInstructionAsync({
        admin,
        cardSet,
        roomId,
        entry: 5n * USDC,
        startTs: start,
        private: false,
      }),
    ],
    admin,
  );
  const ps: Player[] = [];
  for (let i = 0; i < 4; i++) ps.push(await newPlayer(env, 50n * USDC, 20n * USDC, 20n * USDC));
  for (const p of ps) await join(p, roomId);
  for (const p of ps) assert.equal(await balance(p), 15n * USDC);
  const house = await env.tokenBalance(env.houseToken);

  await startAndDraw(roomId);
  const r1 = await playRound(roomId, ps, ["right", "right", "wrong", "wrong"]);
  console.log(`CU royale_settle_round continuing (surfnet): ${r1.computeUnits}`);
  assert.equal((await fetchRoom(env.rpc, await room(roomId))).data.alive, 0b0011);
  const r2 = await playRound(roomId, ps, ["right", "wrong", "wrong", "wrong"]);
  console.log(`CU royale_settle_round finishing (surfnet): ${r2.computeUnits}`);
  const done = (await fetchRoom(env.rpc, await room(roomId))).data;
  assert.equal(done.status, RoomStatus.Finished);
  assert.equal(done.alive, 0b0001);
  assert.equal(done.fee, 400_000n);
  assert.equal(done.share, 19_600_000n);
  assert.equal(await env.tokenBalance(env.houseToken), house + 400_000n);

  const r = await room(roomId);
  for (const p of ps) {
    await env.send([getRoyaleClaimInstruction({ room: r, playerAccount: p.account })], env.relayer);
  }
  assert.deepEqual(await Promise.all(ps.map(balance)), [
    15n * USDC + 19_600_000n,
    15n * USDC,
    15n * USDC,
    15n * USDC,
  ]);
  // The scheduling admin paid the room's rent and gets it back.
  await env.send([getCloseRoomInstruction({ room: r, rentPayer: admin.address })], env.relayer);
  assert.equal((await fetchMaybeRoom(env.rpc, r)).exists, false);
});

test("a private room needs the relayer's co-signature to join", async () => {
  // Private rooms live in the upper half of the id space (scheduled rooms take the lower half).
  const roomId = PRIVATE_ROOM_ID_MIN + 2n;
  const creator = await newPlayer(env, 50n * USDC, 20n * USDC, 20n * USDC);
  const friend = await newPlayer(env, 50n * USDC, 20n * USDC, 20n * USDC);
  const start = (await env.clock()).unixTimestamp + 120n;
  // A player cannot take an id from the scheduled half (squatting a room the backend will open).
  await expectProgramError(
    (async () =>
      env.send(
        [
          await getCreatePrivateRoomInstructionAsync({
            signer: creator.session,
            payer: env.relayer,
            playerAccount: creator.account,
            cardSet,
            roomId: PRIVATE_ROOM_ID_MIN - 1n,
            entry: 10n * USDC,
            startTs: start,
          }),
        ],
        env.relayer,
      ))(),
    BEAGLY_ERROR__ROOM_ID_OUT_OF_RANGE,
  );
  await env.send(
    [
      await getCreatePrivateRoomInstructionAsync({
        signer: creator.session,
        payer: env.relayer,
        playerAccount: creator.account,
        cardSet,
        roomId,
        entry: 10n * USDC,
        startTs: start,
      }),
    ],
    env.relayer,
  );
  const r = await room(roomId);
  assert.equal((await fetchRoom(env.rpc, r)).data.private, true);
  // Without the relayer (which checks the room code offchain) the join is refused.
  const payer = await env.wallet();
  await expectProgramError(
    (async () =>
      env.send(
        [
          await getJoinRoomInstructionAsync({
            signer: friend.session,
            playerAccount: friend.account,
            room: r,
          }),
        ],
        payer,
      ))(),
    BEAGLY_ERROR__COSIGNER_REQUIRED,
  );
  await join(creator, roomId);
  await join(friend, roomId);
  await startAndDraw(roomId);
  await playRound(roomId, [creator, friend], ["wrong", "right"]);
  await env.send(
    [getRoyaleClaimInstruction({ room: r, playerAccount: friend.account })],
    env.relayer,
  );
  // Pot 20, fee 2% = 0.4: the friend gets 19.6.
  assert.equal(await balance(friend), 10n * USDC + 19_600_000n);
  assert.equal(await balance(creator), 10n * USDC);
});

test("a room with fewer than two players at start is cancelled and refunded", async () => {
  const roomId = 3n;
  const start = (await env.clock()).unixTimestamp + 30n;
  await env.send(
    [
      await getScheduleRoomInstructionAsync({
        admin,
        cardSet,
        roomId,
        entry: 5n * USDC,
        startTs: start,
        private: false,
      }),
    ],
    admin,
  );
  const p = await newPlayer(env, 50n * USDC, 20n * USDC, 20n * USDC);
  await join(p, roomId);
  assert.equal(await balance(p), 15n * USDC);
  await env.advanceTime(31);
  const r = await room(roomId);
  await env.send([getCancelRoomInstruction({ room: r })], env.relayer);
  assert.equal((await fetchRoom(env.rpc, r)).data.status, RoomStatus.Cancelled);
  await env.send([getRoyaleClaimInstruction({ room: r, playerAccount: p.account })], env.relayer);
  assert.equal(await balance(p), 20n * USDC);
});
