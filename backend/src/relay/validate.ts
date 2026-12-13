import {
  type Address,
  type CompiledTransactionMessage,
  type CompiledTransactionMessageWithLifetime,
  decompileTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  getTransactionMessageComputeUnitLimit,
  getTransactionMessageComputeUnitPrice,
  getTransactionMessagePriorityFeeLamports,
  type Instruction,
  isTransactionMessageWithBlockhashLifetime,
  type SignatureBytes,
  type Transaction,
  verifySignature,
} from "@solana/kit";

export type RelayStatus = 400 | 403 | 404 | 409 | 422 | 429 | 502 | 503;

/**
 * Where a co-signed tx stopped, when known: `unsent` = refused before it was sent (simulation, no
 * SOL), so it can never land; `landed` = it landed with a program error and the fee was paid.
 */
export type RelayStage = "unsent" | "landed";

export class RelayError extends Error {
  readonly status: RelayStatus;
  readonly code: string;
  readonly stage?: RelayStage;
  /** Extra top-level fields of the error body (e.g. `deal`). */
  readonly extra?: Record<string, string>;
  constructor(
    status: RelayStatus,
    code: string,
    message: string,
    stage?: RelayStage,
    extra?: Record<string, string>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.stage = stage;
    this.extra = extra;
  }
}

export const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111" as Address;
const COMPUTE_BUDGET_ALLOWED = new Set([2, 3, 4]);
const MAX_WIRE_BYTES = 1232;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export interface RelayLimits {
  programId: Address;
  maxPriorityLamports: bigint;
  maxComputeUnits: number;
}

export interface DecodedRelayTx {
  transaction: Transaction;
  instructions: Instruction[];
  signers: Address[];
}

const bad = (message: string) => new RelayError(400, "bad_tx", message);

export async function decodeRelayTx(
  base64: string,
  relayer: Address,
  limits: RelayLimits,
): Promise<DecodedRelayTx> {
  if (!BASE64.test(base64) || base64.length > Math.ceil(MAX_WIRE_BYTES / 3) * 4)
    throw bad("Send one base64 transaction.");
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));
  let transaction: Transaction;
  let compiled: CompiledTransactionMessage & CompiledTransactionMessageWithLifetime;
  try {
    transaction = getTransactionDecoder().decode(bytes);
    compiled = getCompiledTransactionMessageDecoder().decode(
      transaction.messageBytes,
    ) as typeof compiled;
  } catch {
    throw bad("This is not a Solana transaction.");
  }
  if ("addressTableLookups" in compiled && (compiled.addressTableLookups?.length ?? 0) > 0)
    throw bad("Address lookup tables are not accepted.");
  let message: ReturnType<typeof decompileTransactionMessage>;
  try {
    message = decompileTransactionMessage(
      compiled as Parameters<typeof decompileTransactionMessage>[0],
    );
  } catch {
    throw bad("This transaction cannot be read.");
  }
  if (message.feePayer.address !== relayer)
    throw new RelayError(403, "wrong_fee_payer", "The relayer must be the fee payer.");
  if (!isTransactionMessageWithBlockhashLifetime(message))
    throw bad("Use a recent blockhash, not a durable nonce.");

  const signers: Address[] = [];
  for (const [addr, sig] of Object.entries(transaction.signatures) as [
    Address,
    SignatureBytes | null,
  ][]) {
    if (addr === relayer) {
      if (sig?.some((b) => b !== 0)) throw bad("The relayer signature must be left empty.");
      continue;
    }
    const ok =
      sig !== null &&
      (await verifySignature(await getPublicKeyFromAddress(addr), sig, transaction.messageBytes));
    if (!ok)
      throw new RelayError(403, "bad_signature", "The player signature is missing or wrong.");
    signers.push(addr);
  }

  const limit = getTransactionMessageComputeUnitLimit(message);
  if (limit !== undefined && limit > limits.maxComputeUnits)
    throw new RelayError(403, "compute_limit", "The compute unit limit is too high.");
  const price = message.version === 1 ? undefined : getTransactionMessageComputeUnitPrice(message);
  if (price !== undefined && price > 0n && limit === undefined)
    throw new RelayError(403, "compute_limit", "Set a compute unit limit with a priority fee.");
  const priority =
    message.version === 1
      ? (getTransactionMessagePriorityFeeLamports(message) ?? 0n)
      : ((getTransactionMessageComputeUnitPrice(message) ?? 0n) * BigInt(limit ?? 200_000)) /
        1_000_000n;
  if (priority > limits.maxPriorityLamports)
    throw new RelayError(403, "priority_fee", "The priority fee is too high.");

  const instructions: Instruction[] = [];
  for (const ix of message.instructions) {
    if (ix.programAddress === COMPUTE_BUDGET) {
      if (!COMPUTE_BUDGET_ALLOWED.has(ix.data?.[0] ?? -1) || (ix.accounts?.length ?? 0) > 0)
        throw new RelayError(403, "foreign_program", "Only compute limits are accepted.");
      continue;
    }
    if (ix.programAddress !== limits.programId)
      throw new RelayError(403, "foreign_program", "Only Beagly instructions are relayed.");
    instructions.push(ix);
  }
  return { transaction, instructions, signers };
}
