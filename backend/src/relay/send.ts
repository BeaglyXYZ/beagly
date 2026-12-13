import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransaction,
  pipe,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Transaction,
  type TransactionSigner,
} from "@solana/kit";
import { isRpcBusy } from "./rpc.ts";
import { RelayError } from "./validate.ts";

export interface SenderDeps {
  rpc: Rpc<SolanaRpcApi>;
  payer: KeyPairSigner;
  confirmTimeoutMs: number;
  /**
   * Request paths only: when every send so far was refused with 429 (so the tx cannot land) for
   * this long, throw that 429 instead of waiting out the confirm timeout. Unset = keep trying.
   */
  busyGiveUpMs?: number;
  minLamports: bigint;
  log: (line: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const json = (v: unknown) =>
  JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));

export function programError(logs: readonly string[] | null | undefined, err: unknown): string {
  for (const l of logs ?? []) {
    const m = /Error Code: (\w+)/.exec(l);
    if (m) return m[1] as string;
  }
  return json(err);
}

export function createSender(deps: SenderDeps) {
  const { rpc, log } = deps;

  let solCheck = { at: 0, ok: true };
  async function requireSol() {
    if (Date.now() - solCheck.at > 10_000) {
      const { value } = await rpc
        .getBalance(deps.payer.address, { commitment: "confirmed" })
        .send();
      solCheck = { at: Date.now(), ok: value >= deps.minLamports };
    }
    if (!solCheck.ok)
      throw new RelayError(
        503,
        "relayer_low_sol",
        "The game sponsor is out of SOL. Try later.",
        "unsent",
      );
  }

  const wireOf = (tx: Transaction) =>
    getBase64EncodedWireTransaction(tx as Parameters<typeof getBase64EncodedWireTransaction>[0]);

  const signatureOf = (tx: Transaction): Signature =>
    getSignatureFromTransaction(tx as Parameters<typeof getSignatureFromTransaction>[0]);

  async function simulate(tx: Transaction) {
    const sim = await rpc
      .simulateTransaction(wireOf(tx), {
        encoding: "base64",
        commitment: "confirmed",
        sigVerify: true,
      })
      .send();
    if (sim.value.err)
      throw new RelayError(
        422,
        "simulation_failed",
        `The program refused this transaction: ${programError(sim.value.logs, sim.value.err)}.`,
        "unsent",
      );
  }

  const blockhashOf = (tx: Transaction) =>
    getCompiledTransactionMessageDecoder().decode(tx.messageBytes).lifetimeToken;

  async function expired(tx: Transaction, label: string) {
    return rpc
      .isBlockhashValid(blockhashOf(tx) as Parameters<typeof rpc.isBlockhashValid>[0], {
        commitment: "confirmed",
      })
      .send()
      .then((r) => !r.value)
      .catch((e: unknown) => {
        log(`${label}: blockhash check retry: ${(e as Error).message}`);
        return false;
      });
  }

  async function confirm(tx: Transaction, label: string): Promise<Signature> {
    await simulate(tx);
    const wire = wireOf(tx);
    const signature = signatureOf(tx);
    const started = Date.now();
    const deadline = started + deps.confirmTimeoutMs;
    const hardStop = deadline + 300_000;
    let sentAt = 0;
    let accepted = false;
    let refused: unknown = null;
    for (;;) {
      if (Date.now() - sentAt > 4_000) {
        sentAt = Date.now();
        await rpc
          .sendTransaction(wire, { encoding: "base64", skipPreflight: true, maxRetries: 0n })
          .send()
          .then(() => {
            accepted = true;
          })
          .catch((e: unknown) => {
            if (isRpcBusy(e)) refused = e;
            else accepted = true;
            log(`${label}: send retry: ${(e as Error).message}`);
          });
      }
      if (
        deps.busyGiveUpMs !== undefined &&
        !accepted &&
        refused &&
        Date.now() - started >= deps.busyGiveUpMs
      )
        throw refused;
      await sleep(500);
      const status = await rpc
        .getSignatureStatuses([signature])
        .send()
        .catch((e: unknown) => {
          log(`${label}: status retry: ${(e as Error).message}`);
          return null;
        });
      const s = status?.value[0];
      if (s?.err)
        throw new RelayError(
          422,
          "simulation_failed",
          `The transaction failed: ${json(s.err)}.`,
          "landed",
        );
      if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized"))
        return signature;
      if (Date.now() >= deadline && ((await expired(tx, label)) || Date.now() >= hardStop)) {
        const last = await rpc
          .getSignatureStatuses([signature], { searchTransactionHistory: true })
          .send()
          .then((r) => r.value[0])
          .catch(() => null);
        if (last && !last.err && last.confirmationStatus !== "processed") return signature;
        throw new RelayError(502, "send_failed", `The ${label} transaction did not land in time.`);
      }
    }
  }

  async function signOwn(
    ixs: Instruction[],
    feePayer: TransactionSigner = deps.payer,
  ): Promise<{ tx: Transaction; signature: Signature }> {
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const tx = await signTransactionMessageWithSigners(
      pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(feePayer, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
        (m) => appendTransactionMessageInstructions(ixs, m),
      ),
    );
    return { tx, signature: signatureOf(tx) };
  }

  async function sendOwn(ixs: Instruction[], label: string): Promise<Signature> {
    const { tx } = await signOwn(ixs);
    return confirm(tx, label);
  }

  async function cosign(tx: Transaction, label: string): Promise<Signature> {
    await requireSol();
    const signed = await partiallySignTransaction([deps.payer.keyPair], tx);
    return confirm(signed, label);
  }

  async function retry<T>(label: string, f: () => Promise<T>, tries = 4): Promise<T> {
    for (let i = 1; ; i++) {
      try {
        return await f();
      } catch (e) {
        if (i >= tries || isRpcBusy(e)) throw e;
        log(`${label}: attempt ${i} failed: ${(e as Error).message}`);
        await sleep(500 * i);
      }
    }
  }

  async function status(signature: Signature): Promise<"confirmed" | "failed" | "unknown"> {
    const s = (
      await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send()
    ).value[0];
    if (!s) return "unknown";
    if (s.err) return "failed";
    return s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized"
      ? "confirmed"
      : "unknown";
  }

  return { requireSol, confirm, signOwn, sendOwn, cosign, retry, status };
}

export type Sender = ReturnType<typeof createSender>;
