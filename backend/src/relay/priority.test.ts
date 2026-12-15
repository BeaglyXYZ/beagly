import assert from "node:assert/strict";
import { test } from "node:test";
import { findPlayerAccountPda, getQuickPredictInstructionAsync } from "@beagly/client";
import {
  type Address,
  appendTransactionMessageInstructions,
  type Blockhash,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  partiallySignTransactionMessageWithSigners,
  pipe,
  type Rpc,
  type SolanaRpcApi,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import type { Sql } from "../data/db.ts";
import { createRelayer } from "./relayer.ts";
import { RelayError } from "./validate.ts";

const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash;
const unreachable = new Proxy(
  {},
  {
    get: () => {
      throw new Error("must be refused before any RPC or database call");
    },
  },
);

async function setup() {
  const signer = await generateKeyPairSigner();
  const relayer = createRelayer({
    rpc: unreachable as Rpc<SolanaRpcApi>,
    relayer: signer,
    dataset: unreachable as Sql,
    game: unreachable as Sql,
    limits: { depositMaxPriorityLamports: 200_000n },
    log: () => {},
  });
  /** A relayer-paid tx with priority = cuLimit * cuPrice / 1e6 lamports. */
  async function tx(priorityLamports: bigint) {
    const session = await generateKeyPairSigner();
    const [player] = await findPlayerAccountPda({ owner: (await generateKeyPairSigner()).address });
    const ix = await getQuickPredictInstructionAsync({
      signer: session,
      houseToken: "EhpU2P7cSrHTDR168cbJeW2bsL4AdjR3NetjF8K1Xs1E" as Address,
      playerAccount: player,
      quickDeal: "Dea1111111111111111111111111111111111111111" as Address,
      cardSet: "CHmES9dsJr868ZGnBjKzCndG8E5YXrLfSkePSYKVyqUk" as Address,
      cardIndex: 1,
      side: 1,
    });
    const cuLimit = 200_000;
    const m = pipe(
      createTransactionMessage({ version: 0 }),
      (x) => setTransactionMessageFeePayerSigner(createNoopSigner(signer.address), x),
      (x) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: BLOCKHASH, lastValidBlockHeight: 9n },
          x,
        ),
      (x) => appendTransactionMessageInstructions([ix], x),
      (x) => setTransactionMessageComputeUnitLimit(cuLimit, x),
      (x) =>
        setTransactionMessageComputeUnitPrice((priorityLamports * 1_000_000n) / BigInt(cuLimit), x),
    );
    return getBase64EncodedWireTransaction(await partiallySignTransactionMessageWithSigners(m));
  }
  return { relayer, tx };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof RelayError, String(e));
    return e.code;
  }
  assert.fail("expected a RelayError");
};

test("deposit: a priority fee above 10_000 but within the deposit cap passes validation", async () => {
  const { relayer, tx } = await setup();
  // Past the priority check, the deposit reader refuses the non-deposit instruction.
  assert.equal(await code(relayer.deposit(await tx(50_000n), "1.1.1.1")), "unexpected_instruction");
  assert.equal(
    await code(relayer.deposit(await tx(200_000n), "1.1.1.1")),
    "unexpected_instruction",
  );
});

test("deposit: a priority fee above the deposit cap is refused", async () => {
  const { relayer, tx } = await setup();
  assert.equal(await code(relayer.deposit(await tx(200_001n), "1.1.1.1")), "priority_fee");
});

test("other relay routes keep the 10_000 lamport priority cap", async () => {
  const { relayer, tx } = await setup();
  assert.equal(await code(relayer.predict(await tx(50_000n), "1.1.1.1")), "priority_fee");
  assert.equal(await code(relayer.deal(await tx(50_000n), "1.1.1.1")), "priority_fee");
});

test("session: Solflare's 30_000 lamport priority fee passes, above the deposit cap is refused", async () => {
  const { relayer, tx } = await setup();
  // Past the priority check, the session reader refuses the non-set_session instruction.
  assert.equal(await code(relayer.session(await tx(30_000n), "1.1.1.1")), "unexpected_instruction");
  assert.equal(
    await code(relayer.session(await tx(200_000n), "1.1.1.1")),
    "unexpected_instruction",
  );
  assert.equal(await code(relayer.session(await tx(200_001n), "1.1.1.1")), "priority_fee");
});

test("withdraw: Solflare's 30_000 lamport priority fee passes, above the deposit cap is refused", async () => {
  const { relayer, tx } = await setup();
  // Past the priority check, the withdraw reader refuses the non-withdraw instruction.
  assert.equal(
    await code(relayer.withdraw(await tx(30_000n), "1.1.1.1")),
    "unexpected_instruction",
  );
  assert.equal(
    await code(relayer.withdraw(await tx(200_000n), "1.1.1.1")),
    "unexpected_instruction",
  );
  assert.equal(await code(relayer.withdraw(await tx(200_001n), "1.1.1.1")), "priority_fee");
});
