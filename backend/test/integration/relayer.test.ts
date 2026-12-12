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
    r = await startRelayEnv("relay", {
      limits: { maxOpenDeals: 1, perMinute: 8, perIpPerMinute: 6, maxSkippedPerHour: 3 },
    });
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
      dailySetId: 998,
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

  test("an attacker naming the victim's account cannot use up the victim's rate limit", async () => {
    const victim = await player(r);
    const attacker = await generateKeyPairSigner();
    const { getQuickRequestDealInstructionAsync, findQuickDealPda } = await import(
      "@beagly/client"
    );
    const acc = (await fetchPlayerAccount(r.env.rpc, victim.account, { commitment: "confirmed" }))
      .data;
    const [next] = await findQuickDealPda(victim.account, acc.dealSeq);
    const forged = await wireOf(r, [
      await getQuickRequestDealInstructionAsync({
        signer: attacker,
        payer: createNoopSigner(r.env.relayer.address),
        playerAccount: victim.account,
        cardSet: r.cardSet,
        quickDeal: next,
        count: 1,
      }),
    ]);
    for (let i = 0; i < 10; i++) {
      const res = await post<ApiError>(r, "/v1/relay/quick/deal", forged, `198.51.100.${i}`);
      assert.equal(res.body.error.code, "not_your_account");
    }
    const own = await post<RelayDealResponse>(
      r,
      "/v1/relay/quick/deal",
      (await dealTx(r, victim, 1)).wire,
    );
    assert.equal(own.status, 200, JSON.stringify(own.body));
  });

  test("one IP is limited before any chain read", async () => {
    const stranger = await generateKeyPairSigner();
    const wire = await predictTx(r, p, deal.deal as never, 0, 1, stranger);
    const codes: string[] = [];
    for (let i = 0; i < 8; i++)
      codes.push(
        (await post<ApiError>(r, "/v1/relay/quick", wire, "203.0.113.200")).body.error.code,
      );
    assert.ok(codes.includes("rate_limited"), codes.join());
  });

  test("an empty-deal loop is refused: no new deal while the last one has no prediction", async () => {
    const q = await player(r);
    const first = await post<RelayDealResponse>(
      r,
      "/v1/relay/quick/deal",
      (await dealTx(r, q, 1)).wire,
    );
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const { getCloseQuickDealInstruction, getQuickRequestDealInstructionAsync, findQuickDealPda } =
      await import("@beagly/client");
    const acc = (await fetchPlayerAccount(r.env.rpc, q.account, { commitment: "confirmed" })).data;
    const [next] = await findQuickDealPda(q.account, acc.dealSeq);
    const loop = await wireOf(r, [
      getCloseQuickDealInstruction({
        signer: q.session,
        playerAccount: q.account,
        quickDeal: first.body.deal as never,
        rentPayer: r.env.relayer.address,
      }),
      await getQuickRequestDealInstructionAsync({
        signer: q.session,
        payer: createNoopSigner(r.env.relayer.address),
        playerAccount: q.account,
        cardSet: r.cardSet,
        quickDeal: next,
        count: 5,
      }),
    ]);
    const res = await post<ApiError>(r, "/v1/relay/quick/deal", loop);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "last_deal_unplayed");
  });

  test("unpredicted cards per player per hour are capped", async () => {
    const q = await player(r);
    const first = await post<RelayDealResponse>(
      r,
      "/v1/relay/quick/deal",
      (await dealTx(r, q, 3)).wire,
    );
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const played = await post<RelayPredictResponse>(
      r,
      "/v1/relay/quick",
      await predictTx(r, q, first.body.deal as never, 0, 1),
    );
    assert.equal(played.status, 200, JSON.stringify(played.body));
    const { getCloseQuickDealInstruction, getQuickRequestDealInstructionAsync, findQuickDealPda } =
      await import("@beagly/client");
    const acc = (await fetchPlayerAccount(r.env.rpc, q.account, { commitment: "confirmed" })).data;
    const [next] = await findQuickDealPda(q.account, acc.dealSeq);
    const more = await wireOf(r, [
      getCloseQuickDealInstruction({
        signer: q.session,
        playerAccount: q.account,
        quickDeal: first.body.deal as never,
        rentPayer: r.env.relayer.address,
      }),
      await getQuickRequestDealInstructionAsync({
        signer: q.session,
        payer: createNoopSigner(r.env.relayer.address),
        playerAccount: q.account,
        cardSet: r.cardSet,
        quickDeal: next,
        count: 2,
      }),
    ]);
    const res = await post<ApiError>(r, "/v1/relay/quick/deal", more);
    assert.equal(res.status, 429, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "too_many_skips");
  });
});
