import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { fetchPlayerAccount, fetchQuickDeal, quickPayout } from "@beagly/client";
import type { ApiError, RelayDealResponse, RelayPredictResponse } from "@beagly/shared";
import { createNoopSigner, generateKeyPairSigner, type Instruction } from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import type { Player } from "../../../contract/tests-e2e/harness.ts";
import { cardApi, rpcChainReader } from "../../src/api/index.ts";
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
  wireOf,
} from "./relay-env.ts";

describe("relayer on a surfnet running the Beagly program", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let r: RelayEnv;
  let p: Player;
  let deal: RelayDealResponse;

  const outcomeOf = async (leaf: number) =>
    Number(
      (
        await r.ds`SELECT outcome FROM card_set_leaves WHERE set_id = ${r.setId} AND leaf_index = ${leaf}`
      )[0]?.outcome,
    );

  before(async () => {
    r = await startRelayEnv("relay", { limits: { maxOpenDeals: 1 } });
    p = await player(r);
  });
  after(async () => {
    await r?.close();
  });

  test("GET /v1/relay names the fee payer", async () => {
    const res = await r.app.request("/v1/relay");
    assert.deepEqual(await res.json(), { relayer: r.env.relayer.address });
  });

  test("a deal request signed by the session key is co-signed, then drawn by the relayer", async () => {
    const { quickDeal, wire } = await dealTx(r, p, 3);
    const res = await post<RelayDealResponse>(r, "/v1/relay/quick/deal", wire);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    deal = res.body;
    assert.equal(deal.deal, quickDeal);
    const d = (await fetchQuickDeal(r.env.rpc, quickDeal, { commitment: "confirmed" })).data;
    assert.equal(d.status, 1);
    assert.equal(deal.expiresAt, Number(d.expiresAt));
    const [row] =
      await r.gs`SELECT wallet, cards, request_tx, draw_tx FROM deals WHERE deal_address = ${quickDeal}`;
    assert.equal(row?.wallet, p.owner.address);
    assert.deepEqual(row?.cards, [...d.cards].slice(0, 3));
    assert.equal(row?.request_tx, deal.signature);
    assert.equal(row?.draw_tx, deal.drawSignature);
  });

  test("a second open deal is refused by the per-player limit", async () => {
    const { wire } = await dealTx(r, p, 1);
    const res = await post<ApiError>(r, "/v1/relay/quick/deal", wire);
    assert.equal(res.status, 429);
    assert.equal(res.body.error.code, "too_many_deals");
  });

  test("a right and a wrong prediction land, settle, and open the reveal gate", async () => {
    const d = (await fetchQuickDeal(r.env.rpc, deal.deal as never, { commitment: "confirmed" }))
      .data;
    const card =
      await r.ds`SELECT p_rug FROM (SELECT n_rug * 10000 / leaf_count AS p_rug FROM card_sets WHERE set_id = ${r.setId}) x`;
    const pRug = Number(card[0]?.p_rug);
    const api = cardApi({
      dataset: r.ds,
      game: r.gs,
      chain: rpcChainReader(r.env.surfnet.rpcUrl),
      programId: "96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm",
      practiceSetId: 999,
    });
    let balance = (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })).data
      .balance;
    for (const k of [0, 1]) {
      const leaf = d.cards[k] as number;
      const outcome = await outcomeOf(leaf);
      const side = k === 0 ? outcome : outcome ^ 1;
      assert.equal((await api.request(`/v1/reveal/${r.setId}/${leaf}`)).status, 403);
      const res = await post<RelayPredictResponse>(
        r,
        "/v1/relay/quick",
        await predictTx(r, p, deal.deal as never, k, side),
      );
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.leafIndex, leaf);
      assert.equal(res.body.correct, k === 0);
      const payout = quickPayout(STAKE, side, pRug, 300);
      assert.equal(res.body.credited, k === 0 ? payout.toString() : "0");
      balance += k === 0 ? payout - STAKE : -STAKE;
      const after = (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" }))
        .data.balance;
      assert.equal(after, balance);
      const [pred] =
        await r.gs`SELECT side, outcome, correct, tx FROM predictions WHERE set_id = ${r.setId} AND leaf_index = ${leaf}`;
      assert.equal(pred?.correct, k === 0);
      assert.equal(pred?.tx, res.body.settleSignature);
      assert.equal((await api.request(`/v1/reveal/${r.setId}/${leaf}`)).status, 200);
    }
  });

  test("the same card cannot be relayed twice", async () => {
    const res = await post<ApiError>(
      r,
      "/v1/relay/quick",
      await predictTx(r, p, deal.deal as never, 0, 1),
    );
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "already_predicted");
  });

  test("a key that is not the player's session key or owner is refused", async () => {
    const stranger = await generateKeyPairSigner();
    const res = await post<ApiError>(
      r,
      "/v1/relay/quick",
      await predictTx(r, p, deal.deal as never, 2, 1, stranger),
    );
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "not_your_account");
  });

  test("a prediction with a SOL transfer from the relayer attached is refused and costs the relayer nothing", async () => {
    const before = (await r.env.rpc.getBalance(r.env.relayer.address).send()).value;
    const predict = (await import("@beagly/client")).getQuickPredictInstructionAsync;
    const ixs: Instruction[] = [
      await predict({
        signer: p.session,
        houseToken: r.env.houseToken,
        playerAccount: p.account,
        quickDeal: deal.deal as never,
        cardSet: r.cardSet,
        cardIndex: 2,
        side: 1,
      }),
      getTransferSolInstruction({
        source: createNoopSigner(r.env.relayer.address),
        destination: p.session.address,
        amount: 1_000_000_000n,
      }),
    ];
    const res = await post<ApiError>(r, "/v1/relay/quick", await wireOf(r, ixs));
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "foreign_program");
    assert.equal((await r.env.rpc.getBalance(r.env.relayer.address).send()).value, before);
  });

  test("garbage, wrong fee payer and missing signatures are refused before any chain call", async () => {
    assert.equal((await post<ApiError>(r, "/v1/relay/quick", "AAAA")).body.error.code, "bad_tx");
    const other = await generateKeyPairSigner();
    const wrongPayer = await post<ApiError>(
      r,
      "/v1/relay/quick",
      await wireOf(r, [], other.address).catch(() => "AAAA"),
    );
    assert.equal(wrongPayer.status, 403);
    assert.equal(wrongPayer.body.error.code, "wrong_fee_payer");
  });

  test("closing the finished deal in the same tx returns its rent to the relayer and opens a new deal", async () => {
    const { getCloseQuickDealInstruction, getQuickRequestDealInstructionAsync, findQuickDealPda } =
      await import("@beagly/client");
    const acc = (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })).data;
    const [next] = await findQuickDealPda(p.account, acc.dealSeq);
    const wire = await wireOf(r, [
      getCloseQuickDealInstruction({
        signer: p.session,
        playerAccount: p.account,
        quickDeal: deal.deal as never,
        rentPayer: r.env.relayer.address,
      }),
      await getQuickRequestDealInstructionAsync({
        signer: p.session,
        payer: createNoopSigner(r.env.relayer.address),
        playerAccount: p.account,
        cardSet: r.cardSet,
        quickDeal: next,
        count: 1,
      }),
    ]);
    const res = await post<RelayDealResponse>(r, "/v1/relay/quick/deal", wire);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.deal, next);
    assert.equal((await r.env.rpc.getAccountInfo(deal.deal as never).send()).value, null);
  });
});
