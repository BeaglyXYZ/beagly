import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  BEAGLY_ERROR__ALREADY_SETTLED,
  fetchPlayerAccount,
  fetchQuickDeal,
  findQuickDealPda,
  getQuickClaimTimeoutInstructionAsync,
  getQuickDrawInstruction,
  getQuickPredictInstructionAsync,
  getQuickRequestDealInstructionAsync,
} from "@beagly/client";
import type { RelayDealResponse, RelayPredictResponse } from "@beagly/shared";
import type { Address, KeyPairSigner } from "@solana/kit";
import { expectProgramError, type Player } from "../../../contract/tests-e2e/harness.ts";
import { createSweeper, type Sweeper } from "../../src/relay/sweeper.ts";
import {
  dealTx,
  haveProgram,
  PROGRAM_SO,
  player,
  post,
  predictTx,
  type RelayEnv,
  STAKE,
  startRelayEnv,
} from "./relay-env.ts";

const TIMEOUT_SECS = 300;

describe("settle sweeper on a surfnet running the Beagly program", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let r: RelayEnv;
  let sweeper: Sweeper;
  let attacker: KeyPairSigner;

  const outcomeOf = async (leaf: number) =>
    Number(
      (
        await r.ds`SELECT outcome FROM card_set_leaves WHERE set_id = ${r.setId} AND leaf_index = ${leaf}`
      )[0]?.outcome,
    );
  const balanceOf = async (p: Player) =>
    (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })).data.balance;
  const dealOf = async (a: Address) =>
    (await fetchQuickDeal(r.env.rpc, a, { commitment: "confirmed" })).data;

  /** Deal and draw straight on chain, never touching the relayer. */
  async function directDeal(p: Player, count: number): Promise<Address> {
    const acc = (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })).data;
    const [quickDeal] = await findQuickDealPda(p.account, acc.dealSeq);
    await r.env.send(
      [
        await getQuickRequestDealInstructionAsync({
          signer: p.session,
          payer: attacker,
          playerAccount: p.account,
          cardSet: r.cardSet,
          quickDeal,
          count,
        }),
      ],
      attacker,
    );
    await r.env.advanceSlots(3);
    await r.env.send([getQuickDrawInstruction({ quickDeal, cardSet: r.cardSet })], attacker);
    return quickDeal;
  }

  /** A wrong guess sent straight to the program, paid by the attacker. */
  async function directWrongPredict(p: Player, quickDeal: Address, cardIndex: number) {
    const leaf = (await dealOf(quickDeal)).cards[cardIndex] as number;
    const side = (await outcomeOf(leaf)) ^ 1;
    await r.env.send(
      [
        await getQuickPredictInstructionAsync({
          signer: p.session,
          houseToken: r.env.houseToken,
          playerAccount: p.account,
          quickDeal,
          cardSet: r.cardSet,
          cardIndex,
          side,
        }),
      ],
      attacker,
    );
    return { leaf, side };
  }

  const claimTimeout = async (p: Player, quickDeal: Address, cardIndex: number) =>
    r.env.send(
      [
        await getQuickClaimTimeoutInstructionAsync({
          playerAccount: p.account,
          quickDeal,
          cardSet: r.cardSet,
          mint: r.env.mint,
          poolToken: r.env.poolToken,
          houseToken: r.env.houseToken,
          cardIndex,
        }),
      ],
      attacker,
    );

  before(async () => {
    r = await startRelayEnv("sweeper", { limits: { maxOpenDeals: 3 } });
    attacker = await r.env.wallet(10);
    sweeper = createSweeper({ rpc: r.env.rpc, relayer: r.relayer, log: () => {} });
  });
  after(async () => {
    sweeper?.stop();
    await r?.close();
  });

  test("without a settle, a wrong guess sent around the relayer is paid by claim_timeout (the hole)", async () => {
    const p = await player(r);
    const deal = await directDeal(p, 1);
    await directWrongPredict(p, deal, 0);
    const before = await balanceOf(p);
    await r.env.advanceTime(TIMEOUT_SECS + 1);
    await claimTimeout(p, deal, 0);
    assert.ok((await balanceOf(p)) > before, "the timeout paid a wrong guess");
  });

  test("the sweeper settles a direct wrong guess, so claim_timeout fails and nothing is paid", async () => {
    const p = await player(r);
    const deal = await directDeal(p, 2);
    const { leaf, side } = await directWrongPredict(p, deal, 0);
    const afterPredict = await balanceOf(p);
    const sweep = await sweeper.sweepOnce();
    assert.equal(sweep.found, 1);
    assert.equal(sweep.settled, 1);
    const d = await dealOf(deal);
    assert.equal(d.settledMask & 1, 1);
    assert.equal(await balanceOf(p), afterPredict, "a wrong guess credits nothing");
    await r.env.advanceTime(TIMEOUT_SECS + 1);
    await expectProgramError(claimTimeout(p, deal, 0), BEAGLY_ERROR__ALREADY_SETTLED);
    assert.equal(await balanceOf(p), afterPredict);

    const [pred] =
      await r.gs`SELECT wallet, side, outcome, correct, stake, payout, deal_address FROM predictions WHERE set_id = ${r.setId} AND leaf_index = ${leaf}`;
    assert.equal(pred?.wallet, p.owner.address);
    assert.equal(Number(pred?.side), side);
    assert.equal(pred?.correct, false);
    assert.equal(String(pred?.stake), STAKE.toString());
    assert.equal(String(pred?.payout), "0");
    assert.equal(pred?.deal_address, deal);
    const [rev] =
      await r.gs`SELECT tx FROM revealed_leaves WHERE set_id = ${r.setId} AND leaf_index = ${leaf}`;
    assert.ok(rev?.tx);
    const [row] = await r.gs`SELECT wallet, cards FROM deals WHERE deal_address = ${deal}`;
    assert.equal(row?.wallet, p.owner.address);
    assert.deepEqual(row?.cards, [...d.cards].slice(0, 2));
  });

  test("a second sweep finds nothing to do and spends no SOL", async () => {
    const before = (await r.env.rpc.getBalance(r.env.relayer.address).send()).value;
    const sweep = await sweeper.sweepOnce();
    assert.equal(sweep.found, 0);
    assert.equal(sweep.settled, 0);
    assert.equal((await r.env.rpc.getBalance(r.env.relayer.address).send()).value, before);
    const s = sweeper.status();
    assert.equal(s.outstanding, 0);
    assert.ok(s.lastSweepAt !== null);
  });

  test("a relayed prediction racing the sweeper settles once and the player gets a 200", async () => {
    const p = await player(r);
    const res = await post<RelayDealResponse>(
      r,
      "/v1/relay/quick/deal",
      (await dealTx(r, p, 1)).wire,
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const wire = await predictTx(r, p, res.body.deal as never, 0, 1);
    let relayed: { status: number; body: RelayPredictResponse } | undefined;
    const call = post<RelayPredictResponse>(r, "/v1/relay/quick", wire).then((x) => {
      relayed = x;
    });
    const sweeps: Promise<unknown>[] = [];
    while (!relayed) {
      sweeps.push(sweeper.sweepOnce());
      await new Promise((ok) => setTimeout(ok, 50));
    }
    await call;
    await Promise.all(sweeps);
    assert.equal(relayed.status, 200, JSON.stringify(relayed.body));
    const d = await dealOf(res.body.deal as never);
    assert.equal(d.settledMask & 1, 1);
    const preds =
      await r.gs`SELECT tx FROM predictions WHERE deal_address = ${res.body.deal as string}`;
    assert.equal(preds.length, 1);
    assert.equal(preds[0]?.tx, relayed.body.settleSignature);
  });

  test("start() sweeps at once, so predictions left by a dead process are caught on boot", async () => {
    const p = await player(r);
    const deal = await directDeal(p, 1);
    await directWrongPredict(p, deal, 0);
    const live = createSweeper({
      rpc: r.env.rpc,
      relayer: r.relayer,
      intervalMs: 60_000,
      log: () => {},
    });
    live.start();
    try {
      const deadline = Date.now() + 30_000;
      while (((await dealOf(deal)).settledMask & 1) === 0) {
        assert.ok(Date.now() < deadline, "not settled within 30 s");
        await new Promise((ok) => setTimeout(ok, 200));
      }
    } finally {
      live.stop();
    }
  });
});
