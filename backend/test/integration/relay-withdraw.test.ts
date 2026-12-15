import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { fetchPlayerAccount, getWithdrawInstructionAsync } from "@beagly/client";
import type { ApiError, RelayWithdrawResponse } from "@beagly/shared";
import { type Address, createNoopSigner, type Instruction, type KeyPairSigner } from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  findAssociatedTokenPda,
  getCloseAccountInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { USDC } from "../../../contract/tests-e2e/harness.ts";
import {
  haveProgram,
  PROGRAM_SO,
  player,
  post,
  type RelayEnv,
  startRelayEnv,
  wireOf,
} from "./relay-env.ts";

const ROUTE = "/v1/relay/withdraw";
const WALLET_MAX = 2;

describe("sponsored withdraw on a surfnet running the Beagly program", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let r: RelayEnv;

  before(async () => {
    r = await startRelayEnv("withdraw", {
      quickSize: 4,
      limits: { perIpPerMinute: 100, withdrawWalletMaxPerDay: WALLET_MAX, withdrawIpMaxPerDay: 50 },
    });
  });
  after(async () => {
    await r?.close();
  });

  const withdrawIx = (owner: KeyPairSigner, destination: Address, amount = 1n * USDC) =>
    getWithdrawInstructionAsync({
      owner,
      mint: r.env.mint,
      destination,
      poolToken: r.env.poolToken,
      amount,
    });

  const ataOf = async (owner: Address) =>
    (
      await findAssociatedTokenPda({ owner, mint: r.env.mint, tokenProgram: TOKEN_PROGRAM_ADDRESS })
    )[0];

  const send = async (ixs: Instruction[], ip?: string) =>
    post<RelayWithdrawResponse & ApiError>(r, ROUTE, await wireOf(r, ixs), ip);

  const solOf = async (a: Address) =>
    (await r.env.rpc.getBalance(a, { commitment: "confirmed" }).send()).value;

  test("a wallet with 0 SOL withdraws to its own tUSDC account; the relayer pays the fee", async () => {
    const p = await player(r);
    assert.equal(await solOf(p.owner.address), 0n);
    const tokenBefore = await r.env.tokenBalance(p.ownerToken);
    const balanceBefore = (await fetchPlayerAccount(r.env.rpc, p.account)).data.balance;
    const relayerBefore = await solOf(r.env.relayer.address);
    const res = await send([await withdrawIx(p.owner, p.ownerToken, 3n * USDC)]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.playerAccount, p.account);
    assert.equal(res.body.destination, p.ownerToken);
    assert.equal(res.body.amount, (3n * USDC).toString());
    assert.equal(await r.env.tokenBalance(p.ownerToken), tokenBefore + 3n * USDC);
    const acc = (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })).data;
    assert.equal(acc.balance, balanceBefore - 3n * USDC);
    assert.equal(await solOf(p.owner.address), 0n);
    assert.ok(relayerBefore - (await solOf(r.env.relayer.address)) <= 15_000n);
    const [row] =
      await r.gs`SELECT status FROM sponsored_withdrawals WHERE signature = ${res.body.signature}`;
    assert.equal(row?.status, "confirmed");
  });

  test("refuses another wallet's tUSDC account as destination", async () => {
    const p = await player(r);
    const other = await player(r);
    const res = await send([await withdrawIx(p.owner, other.ownerToken)]);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "bad_destination");
  });

  test("refuses the session key as signer", async () => {
    const p = await player(r);
    const res = await send([await withdrawIx(p.session, await ataOf(p.session.address))]);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, "no_account");
  });

  test("refuses a smuggled SOL transfer from the relayer", async () => {
    const p = await player(r);
    const steal = getTransferSolInstruction({
      source: createNoopSigner(r.env.relayer.address),
      destination: p.owner.address,
      amount: 1_000_000n,
    });
    const res = await send([await withdrawIx(p.owner, p.ownerToken), steal]);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "foreign_program");
    const rows = await r.gs`SELECT 1 FROM sponsored_withdrawals WHERE wallet = ${p.owner.address}`;
    assert.equal(rows.length, 0);
  });

  test("refuses when the owner's tUSDC account was closed; its creation is not sponsored", async () => {
    const p = await player(r);
    assert.equal(await r.env.tokenBalance(p.ownerToken), 0n);
    await r.env.send(
      [
        getCloseAccountInstruction({
          account: p.ownerToken,
          destination: r.env.authority.address,
          owner: p.owner,
        }),
      ],
      r.env.authority,
    );
    const res = await send([await withdrawIx(p.owner, p.ownerToken)]);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "no_token_account");
  });

  test("stops at the per-wallet daily limit", async () => {
    const p = await player(r);
    for (let i = 0; i < WALLET_MAX; i++) {
      const ok = await send([await withdrawIx(p.owner, p.ownerToken)]);
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
    }
    const over = await send([await withdrawIx(p.owner, p.ownerToken)]);
    assert.equal(over.status, 429);
    assert.equal(over.body.error.code, "wallet_limit");
  });
});
