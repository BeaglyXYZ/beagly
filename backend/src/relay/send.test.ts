import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendTransactionMessageInstructions,
  type Blockhash,
  createTransactionMessage,
  generateKeyPairSigner,
  getSignatureFromTransaction,
  pipe,
  type Rpc,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  SolanaError,
  type SolanaRpcApi,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import { isRpcBusy } from "./rpc.ts";
import { createSender } from "./send.ts";

const reply = <T>(value: T) => ({ send: async () => value });

async function setup(o: { validFor: number; landsAt: number | null }) {
  const payer = await generateKeyPairSigner();
  const blockhash = (await generateKeyPairSigner()).address as unknown as Blockhash;
  const tx = await signTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(payer, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash({ blockhash, lastValidBlockHeight: 9n }, m),
      (m) =>
        appendTransactionMessageInstructions(
          [getTransferSolInstruction({ source: payer, destination: payer.address, amount: 1n })],
          m,
        ),
    ),
  );
  const seen = { validChecks: [] as string[], statusPolls: 0 };
  const rpc = {
    simulateTransaction: () => reply({ value: { err: null, logs: [] } }),
    sendTransaction: () => reply("sig"),
    getSignatureStatuses: () => {
      seen.statusPolls++;
      const landed = o.landsAt !== null && seen.validChecks.length >= o.landsAt;
      return reply({
        value: [landed ? { err: null, confirmationStatus: "confirmed" } : null],
      });
    },
    isBlockhashValid: (b: string) => {
      seen.validChecks.push(b);
      return reply({ value: seen.validChecks.length <= o.validFor });
    },
  } as unknown as Rpc<SolanaRpcApi>;
  const sender = createSender({
    rpc,
    payer,
    confirmTimeoutMs: 50,
    minLamports: 0n,
    log: () => {},
  });
  return { sender, tx, blockhash, seen };
}

test("a tx not seen by the timeout is still awaited while its blockhash is valid, and lands", async () => {
  const { sender, tx, blockhash, seen } = await setup({ validFor: 3, landsAt: 2 });
  assert.equal(await sender.confirm(tx, "t"), getSignatureFromTransaction(tx));
  assert.ok(seen.validChecks.length >= 2);
  assert.ok(seen.validChecks.every((b) => b === blockhash));
});

test("a tx is reported as not sent only once its blockhash has expired", async () => {
  const { sender, tx, seen } = await setup({ validFor: 2, landsAt: null });
  await assert.rejects(sender.confirm(tx, "t"), /did not land/);
  assert.equal(seen.validChecks.length, 3);
});

const busy = () =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(),
    message: "Too Many Requests",
    statusCode: 429,
  });

test("retry gives up at once on a 429 instead of piling more calls on the RPC", async () => {
  const { sender } = await setup({ validFor: 1, landsAt: null });
  let calls = 0;
  await assert.rejects(
    sender.retry("t", async () => {
      calls++;
      throw busy();
    }),
    (e) => isRpcBusy(e),
  );
  assert.equal(calls, 1);
});

test("with busyGiveUpMs, a tx the RPC only ever refused with 429 fails fast as busy", async () => {
  const payer = await generateKeyPairSigner();
  const blockhash = (await generateKeyPairSigner()).address as unknown as Blockhash;
  const tx = await signTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(payer, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash({ blockhash, lastValidBlockHeight: 9n }, m),
      (m) =>
        appendTransactionMessageInstructions(
          [getTransferSolInstruction({ source: payer, destination: payer.address, amount: 1n })],
          m,
        ),
    ),
  );
  const rpc = {
    simulateTransaction: () => reply({ value: { err: null, logs: [] } }),
    sendTransaction: () => ({
      send: async () => {
        throw busy();
      },
    }),
    getSignatureStatuses: () => reply({ value: [null] }),
    isBlockhashValid: () => reply({ value: true }),
  } as unknown as Rpc<SolanaRpcApi>;
  const sender = createSender({
    rpc,
    payer,
    confirmTimeoutMs: 60_000,
    busyGiveUpMs: 1_200,
    minLamports: 0n,
    log: () => {},
  });
  const started = Date.now();
  await assert.rejects(sender.confirm(tx, "t"), (e) => isRpcBusy(e));
  assert.ok(Date.now() - started < 5_000);
});
