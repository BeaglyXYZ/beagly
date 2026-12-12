import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  BEAGLY_ERROR__INSUFFICIENT_BALANCE,
  fetchPlayerAccount,
  getWithdrawInstructionAsync,
} from "@beagly/client";
import { bootstrap, type Env, expectProgramError, newPlayer, startEnv, USDC } from "./harness.ts";

/** Anchor's ConstraintSeeds: the PDA derived from the signer does not match. */
const CONSTRAINT_SEEDS = 2006;

let env: Env;
before(async () => {
  env = await startEnv();
  await bootstrap(env);
});
after(() => env.stop());

test("deposit + set_session is one wallet signature with the relayer paying", async () => {
  const relayerSol = (await env.rpc.getBalance(env.relayer.address).send()).value;
  const p = await newPlayer(env, 50n * USDC, 30n * USDC, 10n * USDC);
  console.log(`CU deposit + set_session (surfnet): ${p.sent.computeUnits}, ${p.sent.size} bytes`);
  const a = (await fetchPlayerAccount(env.rpc, p.account)).data;
  assert.equal(a.owner, p.owner.address);
  assert.equal(a.balance, 30n * USDC);
  assert.equal(a.sessionKey, p.session.address);
  assert.equal(a.sessionLimit, 10n * USDC);
  assert.equal(a.sessionSpent, 0n);
  assert.equal(a.rentPayer, env.relayer.address);
  assert.equal(await env.tokenBalance(p.ownerToken), 20n * USDC);
  assert.equal(await env.tokenBalance(env.poolToken), 30n * USDC);
  // The wallet and the session key hold no SOL: the relayer paid fees and rent.
  assert.equal((await env.rpc.getBalance(p.owner.address).send()).value, 0n);
  assert.equal((await env.rpc.getBalance(p.session.address).send()).value, 0n);
  assert.ok((await env.rpc.getBalance(env.relayer.address).send()).value < relayerSol);
});

test("only the main wallet withdraws, never the session key", async () => {
  const p = await newPlayer(env, 50n * USDC, 30n * USDC, 10n * USDC);
  const withdraw = (owner: typeof p.owner, amount: bigint) =>
    getWithdrawInstructionAsync({
      owner,
      playerAccount: p.account,
      mint: env.mint,
      destination: p.ownerToken,
      poolToken: env.poolToken,
      amount,
    });
  await expectProgramError(
    (async () => env.send([await withdraw(p.session, USDC)], env.relayer))(),
    CONSTRAINT_SEEDS,
  );
  await expectProgramError(
    (async () => env.send([await withdraw(p.owner, 30n * USDC + 1n)], env.relayer))(),
    BEAGLY_ERROR__INSUFFICIENT_BALANCE,
  );
  const pool = await env.tokenBalance(env.poolToken);
  await env.send([await withdraw(p.owner, 12n * USDC)], env.relayer);
  assert.equal((await fetchPlayerAccount(env.rpc, p.account)).data.balance, 18n * USDC);
  assert.equal(await env.tokenBalance(p.ownerToken), 32n * USDC);
  assert.equal(await env.tokenBalance(env.poolToken), pool - 12n * USDC);
});
