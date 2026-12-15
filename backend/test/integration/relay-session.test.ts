import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  createSessionKey,
  fetchPlayerAccount,
  getSetSessionInstructionAsync,
  getWithdrawInstructionAsync,
  sessionExpiry,
} from "@beagly/client";
import type { ApiError, RelaySessionResponse } from "@beagly/shared";
import { type Address, createNoopSigner, type Instruction, type KeyPairSigner } from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  haveProgram,
  PROGRAM_SO,
  player,
  post,
  type RelayEnv,
  startRelayEnv,
  wireOf,
} from "./relay-env.ts";

const ROUTE = "/v1/relay/session";
const WALLET_MAX = 2;

describe("sponsored session renewal on a surfnet running the Beagly program", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let r: RelayEnv;

  before(async () => {
    r = await startRelayEnv("session", {
      quickSize: 4,
      limits: { perIpPerMinute: 100, sessionWalletMaxPerDay: WALLET_MAX, sessionIpMaxPerDay: 50 },
    });
  });
  after(async () => {
    await r?.close();
  });

  async function sessionIx(owner: KeyPairSigner, sessionKey?: Address, hours = 24) {
    const key = sessionKey ?? (await createSessionKey()).signer.address;
    const now = (await r.env.clock()).unixTimestamp;
    return getSetSessionInstructionAsync({
      owner,
      sessionKey: key,
      expiry: sessionExpiry(now, hours),
      limit: 5_000_000n,
    });
  }

  const send = async (ixs: Instruction[], ip?: string) =>
    post<RelaySessionResponse & ApiError>(r, ROUTE, await wireOf(r, ixs), ip);

  const solOf = async (a: Address) =>
    (await r.env.rpc.getBalance(a, { commitment: "confirmed" }).send()).value;

  test("a wallet with 0 SOL and 0 tUSDC renews its session key; the relayer pays the fee", async () => {
    const p = await player(r);
    assert.equal(await solOf(p.owner.address), 0n);
    assert.equal(await r.env.tokenBalance(p.ownerToken), 0n);
    const { signer: fresh } = await createSessionKey();
    const before = await solOf(r.env.relayer.address);
    const res = await send([await sessionIx(p.owner, fresh.address)]);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.playerAccount, p.account);
    const acc = (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })).data;
    assert.equal(acc.sessionKey, fresh.address);
    assert.equal(Number(acc.sessionExpiry), res.body.expiry);
    assert.equal(await solOf(p.owner.address), 0n);
    assert.ok(before - (await solOf(r.env.relayer.address)) <= 15_000n);
    const [row] =
      await r.gs`SELECT status FROM sponsored_sessions WHERE signature = ${res.body.signature}`;
    assert.equal(row?.status, "confirmed");
  });

  test("refuses the relayer as session key", async () => {
    const p = await player(r);
    const res = await send([await sessionIx(p.owner, r.env.relayer.address)]);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "unexpected_instruction");
  });

  test("refuses a smuggled instruction: a SOL transfer from the relayer or a withdraw", async () => {
    const p = await player(r);
    const steal = getTransferSolInstruction({
      source: createNoopSigner(r.env.relayer.address),
      destination: p.owner.address,
      amount: 1_000_000n,
    });
    const a = await send([await sessionIx(p.owner), steal]);
    assert.equal(a.status, 403);
    assert.equal(a.body.error.code, "foreign_program");
    const withdraw = await getWithdrawInstructionAsync({
      owner: p.owner,
      mint: r.env.mint,
      destination: p.ownerToken,
      poolToken: r.env.poolToken,
      amount: 1n,
    });
    const b = await send([await sessionIx(p.owner), withdraw]);
    assert.equal(b.status, 403);
    assert.equal(b.body.error.code, "unexpected_instruction");
    const rows = await r.gs`SELECT 1 FROM sponsored_sessions WHERE wallet = ${p.owner.address}`;
    assert.equal(rows.length, 0);
  });

  test("refuses a wallet without a PlayerAccount", async () => {
    const { signer: stranger } = await createSessionKey();
    const res = await send([await sessionIx(stranger)]);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, "no_account");
  });

  test("stops at the per-wallet daily limit", async () => {
    const p = await player(r);
    for (let i = 0; i < WALLET_MAX; i++) {
      const ok = await send([await sessionIx(p.owner)]);
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
    }
    const over = await send([await sessionIx(p.owner)]);
    assert.equal(over.status, 429);
    assert.equal(over.body.error.code, "wallet_limit");
  });
});
