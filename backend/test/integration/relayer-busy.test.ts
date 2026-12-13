import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { fetchPlayerAccount, fetchQuickDeal } from "@beagly/client";
import type { ApiError, RelayDealResponse } from "@beagly/shared";
import { SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } from "@solana/kit";
import {
  dealTx,
  haveProgram,
  PROGRAM_SO,
  player,
  post,
  type RelayEnv,
  startRelayEnv,
} from "./relay-env.ts";

describe("relayer under a 429 after a deal request landed", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let r: RelayEnv;
  let limitOnce = false;

  before(async () => {
    r = await startRelayEnv("relay_busy", {
      beforeSlotWait: () => {
        if (!limitOnce) return;
        limitOnce = false;
        throw new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
          headers: new Headers(),
          message: "Too Many Requests",
          statusCode: 429,
        });
      },
    });
  });
  after(async () => {
    await r?.close();
  });

  test("the landed deal is named and recorded, and the next request finishes it (no orphan)", async () => {
    const p = await player(r);
    const { quickDeal, wire } = await dealTx(r, p, 2);
    limitOnce = true;
    const cut = await post<ApiError & { deal: string; signature: string }>(
      r,
      "/v1/relay/quick/deal",
      wire,
    );
    assert.equal(cut.status, 502, JSON.stringify(cut.body));
    assert.equal(cut.body.error.code, "deal_not_drawn");
    assert.equal(cut.body.deal, quickDeal);
    const [row] = await r.gs`SELECT request_tx, cards FROM deals WHERE deal_address = ${quickDeal}`;
    assert.equal(row?.request_tx, cut.body.signature);
    assert.deepEqual(row?.cards, []);
    const seqAfterCut = (
      await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })
    ).data.dealSeq;

    const retry = await post<RelayDealResponse>(
      r,
      "/v1/relay/quick/deal",
      (await dealTx(r, p, 2)).wire,
    );
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.deal, quickDeal);
    assert.equal(retry.body.signature, cut.body.signature);
    const d = (await fetchQuickDeal(r.env.rpc, quickDeal, { commitment: "confirmed" })).data;
    assert.equal(d.status, 1);
    const acc = (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })).data;
    assert.equal(acc.dealSeq, seqAfterCut, "the retry tx must not open a second deal");
    assert.equal(acc.openDeals, 1);
    const [drawn] = await r.gs`SELECT cards FROM deals WHERE deal_address = ${quickDeal}`;
    assert.equal((drawn?.cards as number[] | undefined)?.length, 2);
  });
});
