import assert from "node:assert/strict";
import { test } from "node:test";
import { getDepositInstructionAsync, getWithdrawInstructionAsync } from "@beagly/client";
import {
  type Address,
  createNoopSigner,
  generateKeyPairSigner,
  type Instruction,
} from "@solana/kit";
import { expectedDepositWithSession, readDepositTx } from "./deposit.ts";
import { matchInstructions } from "./quick.ts";
import { RelayError } from "./validate.ts";

const MINT = "ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk" as Address;
const POOL = "EhpU2P7cSrHTDR168cbJeW2bsL4AdjR3NetjF8K1Xs1E" as Address;
const OWNER_TOKEN = "CHmES9dsJr868ZGnBjKzCndG8E5YXrLfSkePSYKVyqUk" as Address;

async function setup() {
  const relayer = (await generateKeyPairSigner()).address;
  const owner = (await generateKeyPairSigner()).address;
  const session = (await generateKeyPairSigner()).address;
  const args = {
    owner,
    relayer,
    mint: MINT,
    poolToken: POOL,
    ownerToken: OWNER_TOKEN,
    amount: 5_000_000n,
    sessionKey: session,
    expiry: 1_900_000_000n,
    limit: 5_000_000n,
  };
  return { relayer, owner, session, args, ixs: await expectedDepositWithSession(args) };
}

function refused(f: () => unknown, code: string) {
  assert.throws(f, (e: unknown) => {
    assert.ok(e instanceof RelayError, String(e));
    assert.equal(e.code, code);
    return true;
  });
}

test("reads owner, amount and session from deposit + set_session", async () => {
  const s = await setup();
  const r = readDepositTx(s.ixs, s.relayer);
  assert.equal(r.owner, s.owner);
  assert.equal(r.amount, 5_000_000n);
  assert.equal(r.sessionKey, s.session);
  assert.equal(r.expiry, 1_900_000_000n);
  assert.equal(r.limit, 5_000_000n);
  assert.equal(matchInstructions(s.ixs, s.ixs, s.relayer, [s.owner]), true);
});

test("refuses a deposit without set_session, the reverse order, or a third instruction", async () => {
  const s = await setup();
  const [deposit, session] = s.ixs as [Instruction, Instruction];
  refused(() => readDepositTx([deposit], s.relayer), "unexpected_instruction");
  refused(() => readDepositTx([session, deposit], s.relayer), "unexpected_instruction");
  refused(() => readDepositTx([deposit, session, session], s.relayer), "unexpected_instruction");
  const withdraw = await getWithdrawInstructionAsync({
    owner: createNoopSigner(s.owner),
    mint: MINT,
    destination: OWNER_TOKEN,
    poolToken: POOL,
    amount: 1n,
  });
  refused(() => readDepositTx([deposit, session, withdraw], s.relayer), "unexpected_instruction");
  refused(() => readDepositTx([withdraw, session], s.relayer), "unexpected_instruction");
});

test("refuses the relayer as owner or as session key", async () => {
  const s = await setup();
  const asOwner = await expectedDepositWithSession({ ...s.args, owner: s.relayer });
  refused(() => readDepositTx(asOwner, s.relayer), "unexpected_instruction");
  const asSession = await expectedDepositWithSession({ ...s.args, sessionKey: s.relayer });
  refused(() => readDepositTx(asSession, s.relayer), "unexpected_instruction");
});

test("refuses truncated or padded instruction data", async () => {
  const s = await setup();
  const [deposit, session] = s.ixs as [Instruction, Instruction];
  const short = { ...deposit, data: (deposit.data as Uint8Array).slice(0, 12) };
  refused(() => readDepositTx([short, session], s.relayer), "unexpected_instruction");
  const long = { ...session, data: new Uint8Array([...(session.data ?? []), 0]) };
  refused(() => readDepositTx([deposit, long], s.relayer), "unexpected_instruction");
});

test("the rebuilt pair does not match a foreign mint, token account, payer or extra signer", async () => {
  const s = await setup();
  const other = (await generateKeyPairSigner()).address;
  for (const change of [
    { mint: other },
    { ownerToken: other },
    { poolToken: other },
    { relayer: other },
  ]) {
    const received = await expectedDepositWithSession({ ...s.args, ...change });
    assert.equal(
      matchInstructions(received, s.ixs, s.relayer, [s.owner]),
      false,
      JSON.stringify(change),
    );
  }
  const relayerPaysNothing = await getDepositInstructionAsync({
    owner: createNoopSigner(s.owner),
    payer: createNoopSigner(s.owner),
    mint: MINT,
    ownerToken: OWNER_TOKEN,
    poolToken: POOL,
    amount: 5_000_000n,
  });
  assert.equal(
    matchInstructions([relayerPaysNothing, s.ixs[1] as Instruction], s.ixs, s.relayer, [s.owner]),
    false,
  );
  assert.equal(matchInstructions(s.ixs, s.ixs, s.relayer, [s.owner, other]), false);
});
