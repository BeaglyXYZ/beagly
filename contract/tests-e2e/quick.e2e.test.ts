import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  BEAGLY_ERROR__REVEAL_TIMEOUT_NOT_REACHED,
  CardSetKind,
  fetchPlayerAccount,
  fetchQuickDeal,
  findQuickDealPda,
  getQuickClaimTimeoutInstructionAsync,
  getQuickDrawInstruction,
  getQuickPredictInstructionAsync,
  getQuickRequestDealInstructionAsync,
  getQuickSettleInstructionAsync,
  quickPayout,
  SLOT_HASHES_SYSVAR,
} from "@beagly/client";
import { drawRand, drawSeed } from "@beagly/shared";
import type { Address } from "@solana/kit";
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

const STAKE = 2n * USDC;
let env: Env;
let set: TestSet;
let cardSet: Address;

before(async () => {
  env = await startEnv();
  const { admin } = await bootstrap(env, 1_000n * USDC);
  set = testSetWithRugs(1, 100, 60, 7);
  cardSet = await publish(env, admin, set, CardSetKind.Quick, STAKE);
});
after(() => env.stop());

/** Session key requests `count` cards (relayer pays), slots pass, the relayer draws them. */
async function deal(p: Player, count: number, from: Address = cardSet) {
  const seq = (await fetchPlayerAccount(env.rpc, p.account)).data.dealSeq;
  const [quickDeal] = await findQuickDealPda(p.account, seq);
  await env.send(
    [
      await getQuickRequestDealInstructionAsync({
        signer: p.session,
        payer: env.relayer,
        playerAccount: p.account,
        cardSet: from,
        quickDeal,
        count,
      }),
    ],
    env.relayer,
  );
  await env.advanceSlots(3);
  await env.send([getQuickDrawInstruction({ quickDeal, cardSet: from })], env.relayer);
  return quickDeal;
}

const predictIx = (
  p: Player,
  quickDeal: Address,
  cardIndex: number,
  side: number,
  from = cardSet,
) =>
  getQuickPredictInstructionAsync({
    signer: p.session,
    houseToken: env.houseToken,
    playerAccount: p.account,
    quickDeal,
    cardSet: from,
    cardIndex,
    side,
  });

const settleIx = async (
  p: Player,
  quickDeal: Address,
  cardIndex: number,
  s = set,
  from = cardSet,
) => {
  const leaf = (await fetchQuickDeal(env.rpc, quickDeal)).data.cards[cardIndex] as number;
  return getQuickSettleInstructionAsync({
    playerAccount: p.account,
    quickDeal,
    cardSet: from,
    mint: env.mint,
    poolToken: env.poolToken,
    houseToken: env.houseToken,
    cardIndex,
    ...s.reveal(leaf),
  });
};

test("the deal is drawn from SlotHashes and anyone can recompute it", async () => {
  const p = await newPlayer(env, 100n * USDC, 100n * USDC, 50n * USDC);
  const quickDeal = await deal(p, 3);
  const d = (await fetchQuickDeal(env.rpc, quickDeal)).data;
  assert.equal(d.count, 3);
  assert.equal(d.stake, STAKE);
  // Recompute: hash of the first slot >= seed_slot in SlotHashes, then the forward probe.
  const sh = await env.rpc.getAccountInfo(SLOT_HASHES_SYSVAR, { encoding: "base64" }).send();
  const data = Buffer.from(sh.value?.data[0] ?? "", "base64");
  const n = Number(data.readBigUInt64LE(0));
  let slotHash: Uint8Array | undefined;
  for (let i = 0; i < n; i++) {
    if (data.readBigUInt64LE(8 + i * 40) < d.seedSlot) break;
    slotHash = data.subarray(16 + i * 40, 48 + i * 40);
  }
  assert.ok(slotHash, "seed slot hash is in SlotHashes");
  const seed = drawSeed(d.drawId, d.seedSlot, slotHash, set.root);
  const used = new Set<number>();
  const expected = [0, 1, 2].map((k) => {
    let i = Number(drawRand(seed, k) % 100n);
    while (used.has(i)) i = (i + 1) % 100;
    used.add(i);
    return i;
  });
  assert.deepEqual(d.cards.slice(0, 3), expected);
});

test("predict + settle is one transaction signed by the session key, relayer paying", async () => {
  const p = await newPlayer(env, 100n * USDC, 100n * USDC, 50n * USDC);
  const quickDeal = await deal(p, 3);
  const leaf = (await fetchQuickDeal(env.rpc, quickDeal)).data.cards[0] as number;
  const truth = set.outcomes[leaf] as number;
  const sent = await env.send(
    [await predictIx(p, quickDeal, 0, truth), await settleIx(p, quickDeal, 0)],
    env.relayer,
  );
  console.log(
    `CU quick_predict + quick_settle (depth 7, surfnet): ${sent.computeUnits}, ${sent.size} bytes`,
  );
  const payout = quickPayout(STAKE, truth, set.pRugBps, 300);
  const a = (await fetchPlayerAccount(env.rpc, p.account)).data;
  assert.equal(a.balance, 100n * USDC - STAKE + payout);
  assert.equal(a.sessionSpent, STAKE);
  // Cards 1 and 2 are skipped by scrolling past them: no money moves for them.
  assert.equal((await env.rpc.getBalance(p.session.address).send()).value, 0n);
});

test("claim_timeout pays a prediction whose reveal was withheld", async () => {
  const p = await newPlayer(env, 100n * USDC, 100n * USDC, 50n * USDC);
  const quickDeal = await deal(p, 1);
  const leaf = (await fetchQuickDeal(env.rpc, quickDeal)).data.cards[0] as number;
  const wrong = (set.outcomes[leaf] as number) ^ 1;
  await env.send([await predictIx(p, quickDeal, 0, wrong)], env.relayer);
  const anyone = await env.wallet();
  const claim = () =>
    getQuickClaimTimeoutInstructionAsync({
      playerAccount: p.account,
      quickDeal,
      cardSet,
      mint: env.mint,
      poolToken: env.poolToken,
      houseToken: env.houseToken,
      cardIndex: 0,
    });
  await expectProgramError(
    (async () => env.send([await claim()], anyone))(),
    BEAGLY_ERROR__REVEAL_TIMEOUT_NOT_REACHED,
  );
  await env.advanceTime(301);
  await env.send([await claim()], anyone);
  const payout = quickPayout(STAKE, wrong, set.pRugBps, 300);
  assert.equal(
    (await fetchPlayerAccount(env.rpc, p.account)).data.balance,
    100n * USDC - STAKE + payout,
  );
});

test("predict + settle at depth 14 fits one transaction", async () => {
  const big = testSetWithRugs(2, 16_384, 9_830, 14);
  const bigSet = await publish(env, env.authority, big, CardSetKind.Quick, USDC);
  const p = await newPlayer(env, 100n * USDC, 100n * USDC, 50n * USDC);
  const quickDeal = await deal(p, 1, bigSet);
  const sent = await env.send(
    [await predictIx(p, quickDeal, 0, 1, bigSet), await settleIx(p, quickDeal, 0, big, bigSet)],
    env.relayer,
  );
  console.log(
    `CU quick_predict + quick_settle (depth 14, surfnet): ${sent.computeUnits}, ${sent.size} bytes`,
  );
  assert.ok(sent.size <= 1232);
});
