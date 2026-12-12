import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BEAGLY_PROGRAM_ADDRESS,
  findPlayerAccountPda,
  getQuickPredictInstructionAsync,
} from "@beagly/client";
import {
  type Address,
  appendTransactionMessageInstructions,
  type Blockhash,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import { expectedQuickPredict, matchInstructions } from "./quick.ts";
import { decodeRelayTx, RelayError } from "./validate.ts";

const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash;
const HOUSE_TOKEN = "EhpU2P7cSrHTDR168cbJeW2bsL4AdjR3NetjF8K1Xs1E" as Address;
const CARD_SET = "CHmES9dsJr868ZGnBjKzCndG8E5YXrLfSkePSYKVyqUk" as Address;
const DEAL = "Dea1111111111111111111111111111111111111111" as Address;
const LIMITS = { maxPriorityLamports: 10_000n, maxComputeUnits: 400_000 };

interface Built {
  relayer: Address;
  session: KeyPairSigner;
  player: Address;
  wire: string;
  predict: Instruction;
}

async function build(
  o: {
    extra?: (relayer: Address, session: KeyPairSigner) => Instruction[];
    mutate?: (ix: Instruction) => Instruction;
    feePayer?: Address;
    cuLimit?: number;
    cuPrice?: bigint;
    sign?: boolean;
  } = {},
): Promise<Built> {
  const relayer = (await generateKeyPairSigner()).address;
  const session = await generateKeyPairSigner();
  const [player] = await findPlayerAccountPda({ owner: (await generateKeyPairSigner()).address });
  const predict = await getQuickPredictInstructionAsync({
    signer: session,
    houseToken: HOUSE_TOKEN,
    playerAccount: player,
    quickDeal: DEAL,
    cardSet: CARD_SET,
    cardIndex: 1,
    side: 1,
  });
  const ixs = [o.mutate ? o.mutate(predict) : predict, ...(o.extra?.(relayer, session) ?? [])];
  let m = pipe(
    createTransactionMessage({ version: 0 }),
    (x) => setTransactionMessageFeePayerSigner(createNoopSigner(o.feePayer ?? relayer), x),
    (x) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: BLOCKHASH, lastValidBlockHeight: 9n },
        x,
      ),
    (x) => appendTransactionMessageInstructions(ixs, x),
  );
  if (o.cuLimit !== undefined) m = setTransactionMessageComputeUnitLimit(o.cuLimit, m);
  if (o.cuPrice !== undefined) m = setTransactionMessageComputeUnitPrice(o.cuPrice, m);
  const signed = await partiallySignTransactionMessageWithSigners(m);
  const tx =
    o.sign === false
      ? {
          ...signed,
          signatures: Object.fromEntries(Object.keys(signed.signatures).map((k) => [k, null])),
        }
      : signed;
  return {
    relayer,
    session,
    player,
    wire: getBase64EncodedWireTransaction(tx as typeof signed),
    predict,
  };
}

async function rejects(p: Promise<unknown>, code: string) {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof RelayError, String(e));
    assert.equal(e.code, code);
    return true;
  });
}

const decode = (b: Built, relayer = b.relayer) =>
  decodeRelayTx(b.wire, relayer, { programId: BEAGLY_PROGRAM_ADDRESS, ...LIMITS });

test("accepts a predict signed by the session key with the relayer as fee payer", async () => {
  const b = await build();
  const d = await decode(b);
  assert.deepEqual(d.signers, [b.session.address]);
  assert.equal(d.instructions.length, 1);
});

test("rejects bytes that are not a transaction", async () => {
  const b = await build();
  await rejects(
    decodeRelayTx("bm90IGEgdHg=", b.relayer, { programId: BEAGLY_PROGRAM_ADDRESS, ...LIMITS }),
    "bad_tx",
  );
  await rejects(
    decodeRelayTx("%%%", b.relayer, { programId: BEAGLY_PROGRAM_ADDRESS, ...LIMITS }),
    "bad_tx",
  );
});

test("rejects a fee payer other than the relayer", async () => {
  const b = await build({ feePayer: (await generateKeyPairSigner()).address });
  await rejects(decode(b), "wrong_fee_payer");
});

test("rejects a transaction whose player signature is missing", async () => {
  const b = await build({ sign: false });
  await rejects(decode(b), "bad_signature");
});

test("rejects a transaction whose signature is for other bytes", async () => {
  const b = await build();
  const other = await build();
  const raw = Buffer.from(b.wire, "base64");
  const otherRaw = Buffer.from(other.wire, "base64");
  otherRaw.set(raw.subarray(1 + 64, 1 + 128), 1 + 64);
  await rejects(decode({ ...other, wire: otherRaw.toString("base64") }), "bad_signature");
});

test("rejects any instruction outside the Beagly program, such as a SOL transfer from the relayer", async () => {
  const b = await build({
    extra: (relayer, session) => [
      getTransferSolInstruction({
        source: createNoopSigner(relayer),
        destination: session.address,
        amount: 1_000_000_000n,
      }),
    ],
  });
  await rejects(decode(b), "foreign_program");
});

test("rejects a priority fee above the cap and accepts a small compute budget", async () => {
  await rejects(decode(await build({ cuLimit: 200_000, cuPrice: 1_000_000n })), "priority_fee");
  await rejects(decode(await build({ cuLimit: 1_400_000 })), "compute_limit");
  const ok = await decode(await build({ cuLimit: 60_000, cuPrice: 1_000n }));
  assert.equal(ok.instructions.length, 1);
});

test("matches the canonical quick_predict and refuses any change to its accounts or data", async () => {
  const b = await build();
  const d = await decode(b);
  const expected = await expectedQuickPredict({
    signer: b.session.address,
    playerAccount: b.player,
    quickDeal: DEAL,
    cardSet: CARD_SET,
    houseToken: HOUSE_TOKEN,
    cardIndex: 1,
    side: 1,
  });
  assert.equal(matchInstructions(d.instructions, [expected], b.relayer, d.signers), true);

  const wrongHouse = await expectedQuickPredict({
    signer: b.session.address,
    playerAccount: b.player,
    quickDeal: DEAL,
    cardSet: CARD_SET,
    houseToken: DEAL,
    cardIndex: 1,
    side: 1,
  });
  assert.equal(matchInstructions(d.instructions, [wrongHouse], b.relayer, d.signers), false);

  const writableSet = await build({
    mutate: (ix) => ({
      ...ix,
      accounts: ix.accounts?.map((a, i) => (i === 6 ? { ...a, role: 1 } : a)),
    }),
  });
  const dw = await decode(writableSet);
  const exp2 = await expectedQuickPredict({
    signer: writableSet.session.address,
    playerAccount: writableSet.player,
    quickDeal: DEAL,
    cardSet: CARD_SET,
    houseToken: HOUSE_TOKEN,
    cardIndex: 1,
    side: 1,
  });
  assert.equal(matchInstructions(dw.instructions, [exp2], writableSet.relayer, dw.signers), false);

  const longer = await build({
    mutate: (ix) => ({ ...ix, data: new Uint8Array([...(ix.data ?? []), 0]) }),
  });
  const dl = await decode(longer);
  const exp3 = await expectedQuickPredict({
    signer: longer.session.address,
    playerAccount: longer.player,
    quickDeal: DEAL,
    cardSet: CARD_SET,
    houseToken: HOUSE_TOKEN,
    cardIndex: 1,
    side: 1,
  });
  assert.equal(matchInstructions(dl.instructions, [exp3], longer.relayer, dl.signers), false);
});

test("rejects a compute unit price without a compute unit limit", async () => {
  await rejects(decode(await build({ cuPrice: 1n })), "compute_limit");
  const ok = await decode(await build({ cuPrice: 0n }));
  assert.equal(ok.instructions.length, 1);
});
