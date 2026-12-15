// Transaction builders. Relayed txs (deposit, deal, predict): fee payer = the relayer
// (`GET /v1/relay`), its signature left empty, signed here by the wallet or the session key and
// posted as base64 to the backend. Wallet-paid txs (withdraw, set_session alone): the wallet signs
// and pays the SOL fee, and this file sends them to devnet.

import {
  getCloseQuickDealInstruction,
  getDepositWithSessionInstructions,
  getQuickPredictInstructionAsync,
  getQuickRequestDealInstructionAsync,
  getSetSessionInstructionAsync,
  getWithdrawInstructionAsync,
  SIDE_RUG,
  SIDE_RUN,
} from "@beagly/client";
import type { Side } from "@beagly/shared";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  type CompiledTransactionMessage,
  type CompiledTransactionMessageWithLifetime,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  getSignersFromTransactionMessage,
  type Instruction,
  pipe,
  type Signature,
  setTransactionMessageFeePayer,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  signTransactionMessageWithSigners,
  type Transaction,
  type TransactionSigner,
} from "@solana/kit";
import { findAta, gameConfig, rpc } from "./chain";
import { SESSION_LIMIT } from "./session";

const noops = new Map<Address, TransactionSigner>();
/** One no-op signer per address: Kit refuses two different signer objects for one address. */
const noop = (a: Address) => {
  let s = noops.get(a);
  if (!s) {
    s = createNoopSigner(a);
    noops.set(a, s);
  }
  return s;
};

/** RUG = 1, RUN = 0 (onchain encoding, packages/shared hash.ts). */
export const sideCode = (side: Side) => (side === "RUG" ? SIDE_RUG : SIDE_RUN);

const COMPUTE_BUDGET = address("ComputeBudget111111111111111111111111111111");
/** Compute units asked for a relayed tx: enough for deposit + set_session or a deal. */
const RELAY_CU_LIMIT = 300_000;
/** Priority fee per compute unit, micro-lamports: 300k CU x 1000 = 300 lamports, far under the
 * relayer's 10,000-lamport cap (backend/src/relay/relayer.ts). */
const RELAY_CU_PRICE = 1_000n;

/**
 * SetComputeUnitLimit and SetComputeUnitPrice, set by Beagly itself. Without them a wallet that
 * modifies before signing (Phantom) adds its own priority fee, often above what the relayer
 * accepts ("The priority fee is too high"). Most wallets then leave them alone; one that still
 * changes them is caught in `relayTx`.
 */
function computeBudget(): Instruction[] {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, RELAY_CU_LIMIT, true);
  const price = new Uint8Array(9);
  price[0] = 3;
  new DataView(price.buffer).setBigUint64(1, RELAY_CU_PRICE, true);
  return [
    { programAddress: COMPUTE_BUDGET, data: limit },
    { programAddress: COMPUTE_BUDGET, data: price },
  ];
}

/** A base64 wire tx with fee payer = relayer, signed by every non-relayer signer in `ixs`. */
export async function relayTx(relayer: Address, ixs: Instruction[]): Promise<string> {
  // "finalized", not "confirmed": the public devnet RPC is many nodes behind a load balancer, and
  // a just-confirmed blockhash can be unknown to the node the relayer sends through
  // ("BlockhashNotFound"). A finalized one is known everywhere and still valid for about a minute.
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "finalized" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(relayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions([...computeBudget(), ...ixs], m),
  );
  const tx = compileTransaction(message);
  let signed: Transaction = tx;
  // Wallets first (they may only offer modify-and-sign), then the session key and the no-op
  // relayer, which only add signatures.
  const signers = [...getSignersFromTransactionMessage(message)].sort(
    (a: TransactionSigner, b: TransactionSigner) =>
      Number("signTransactions" in a) - Number("signTransactions" in b),
  );
  for (const s of signers) {
    if ("signTransactions" in s) {
      const [sigs] = await s.signTransactions([signed as never]);
      signed = { ...signed, signatures: { ...signed.signatures, ...sigs } };
    } else if ("modifyAndSignTransactions" in s) {
      // A Wallet Standard wallet only offers this: it may change the tx before signing. Some
      // (Solflare) raise the priority fee. A change to the compute budget alone is kept and sent:
      // the relayer checks the fee against its cap (higher for deposits) and refuses it with
      // `priority_fee` if too high. Any other change is refused here, before it is sent.
      const [out] = (await s.modifyAndSignTransactions([
        signed as never,
      ])) as readonly Transaction[];
      if (!out) throw new Error("Your wallet did not sign. Try again.");
      if (!sameBytes(out.messageBytes, signed.messageBytes)) {
        console.warn("[beagly] the wallet changed a relayed transaction", {
          before: feeOf(signed),
          after: feeOf(out),
        });
        if (!onlyBudgetChanged(signed, out)) throw new WalletChangedTx();
        if (!out.signatures[s.address]) throw new Error("Your wallet did not sign. Try again.");
        // Signers after this one sign the wallet's version.
        signed = out;
        continue;
      }
      const sig = out.signatures[s.address];
      if (!sig) throw new Error("Your wallet did not sign. Try again.");
      signed = { ...signed, signatures: { ...signed.signatures, [s.address]: sig } };
    } else {
      throw new Error(
        "This wallet can only sign and send at once. Use Phantom, Solflare or Backpack.",
      );
    }
  }
  return getBase64EncodedWireTransaction(signed as never);
}

/** The wallet changed more than the fee in a tx the relayer pays for, so it is not sent. */
export class WalletChangedTx extends Error {
  constructor() {
    super("Your wallet changed the transaction before signing. Use Phantom instead.");
    this.name = "WalletChangedTx";
  }
}

type Compiled = CompiledTransactionMessage & CompiledTransactionMessageWithLifetime;
const decodeMessage = (tx: Transaction) =>
  getCompiledTransactionMessageDecoder().decode(tx.messageBytes) as Compiled;

/**
 * True when `after` differs from `before` only in compute budget instructions: same version, fee
 * payer, blockhash and signers, every account with the same signer and writable flags, no address
 * lookup table, and the same other instructions (programs, accounts and data, compared by address,
 * so a reordered account list does not hide a change).
 */
function onlyBudgetChanged(before: Transaction, after: Transaction): boolean {
  const a = decodeMessage(before);
  const b = decodeMessage(after);
  if (!("instructions" in a) || !("instructions" in b)) return false;
  if (a.version !== b.version || a.lifetimeToken !== b.lifetimeToken) return false;
  // An index into a lookup table is not in `staticAccounts`, so it could not be compared.
  const lookups = (m: typeof a) =>
    "addressTableLookups" in m ? (m.addressTableLookups?.length ?? 0) : 0;
  if (lookups(a) > 0 || lookups(b) > 0) return false;
  if (a.staticAccounts[0] !== b.staticAccounts[0]) return false;
  const signers = (m: typeof a) => m.staticAccounts.slice(0, m.header.numSignerAccounts).join();
  if (signers(a) !== signers(b)) return false;
  // Signer and writable flag of every account but the compute budget program (adding it is fine).
  const roles = (m: typeof a) => {
    const { numSignerAccounts: s, numReadonlySignerAccounts: rs } = m.header;
    const n = m.staticAccounts.length;
    const writableUpTo = n - m.header.numReadonlyNonSignerAccounts;
    return m.staticAccounts
      .map((acc, i) =>
        acc === COMPUTE_BUDGET
          ? ""
          : `${acc}:${i < s ? "s" : ""}${(i < s ? i < s - rs : i < writableUpTo) ? "w" : ""}`,
      )
      .filter(Boolean)
      .sort()
      .join();
  };
  if (roles(a) !== roles(b)) return false;
  const rest = (m: typeof a) =>
    m.instructions
      .filter((ix) => m.staticAccounts[ix.programAddressIndex] !== COMPUTE_BUDGET)
      .map((ix) =>
        [
          m.staticAccounts[ix.programAddressIndex],
          (ix.accountIndices ?? []).map((i) => m.staticAccounts[i]).join(),
          Array.from(ix.data ?? []).join(),
        ].join("|"),
      )
      .join("\n");
  return rest(a) === rest(b);
}

const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a.length === b.length && Array.from(a).every((v, i) => v === b[i]);

/** Compute unit limit and price (micro-lamports) in a signed tx, null when it sets none. */
function feeOf(tx: Transaction): { limit: number | null; price: bigint | null } {
  const m = decodeMessage(tx);
  let limit: number | null = null;
  let price: bigint | null = null;
  if (!("instructions" in m)) return { limit, price };
  for (const ix of m.instructions) {
    if (m.staticAccounts[ix.programAddressIndex] !== COMPUTE_BUDGET || !ix.data) continue;
    const d = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
    if (ix.data[0] === 2 && ix.data.length >= 5) limit = d.getUint32(1, true);
    if (ix.data[0] === 3 && ix.data.length >= 9) price = d.getBigUint64(1, true);
  }
  return { limit, price };
}

/** True when the wallet can sign without sending (needed for any relayed tx). */
export const canPartiallySign = (wallet: TransactionSigner) =>
  "modifyAndSignTransactions" in wallet || "signTransactions" in wallet;

export interface DepositTxInput {
  wallet: TransactionSigner;
  relayer: Address;
  amount: bigint;
  sessionKey: Address;
  expiry: bigint;
}

/**
 * `deposit` + `set_session` in one tx for `POST /v1/relay/deposit`: from the wallet's tUSDC
 * account, fee payer and rent payer = relayer. One wallet signature.
 */
export async function buildDepositTx(i: DepositTxInput): Promise<string> {
  if (!canPartiallySign(i.wallet))
    throw new Error(
      "This wallet can only sign and send at once. Use Phantom, Solflare or Backpack.",
    );
  const c = await gameConfig();
  const ixs = await getDepositWithSessionInstructions({
    owner: i.wallet,
    payer: noop(i.relayer),
    mint: c.mint,
    ownerToken: await findAta(i.wallet.address, c.mint),
    amount: i.amount,
    sessionKey: i.sessionKey,
    expiry: i.expiry,
    limit: SESSION_LIMIT,
  });
  return relayTx(i.relayer, ixs);
}

export interface DealTxInput {
  session: TransactionSigner;
  relayer: Address;
  playerAccount: Address;
  cardSet: Address;
  /** The QuickDeal PDA for `PlayerAccount.dealSeq`. */
  quickDeal: Address;
  count: number;
  /** A finished deal to close first (its rent goes back to the relayer). */
  close?: Address;
}

/** `[close_quick_deal]? + quick_request_deal`, signed by the session key, for `/v1/relay/quick/deal`. */
export async function buildDealTx(i: DealTxInput): Promise<string> {
  const ixs: Instruction[] = [];
  if (i.close)
    ixs.push(
      getCloseQuickDealInstruction({
        signer: i.session,
        playerAccount: i.playerAccount,
        quickDeal: i.close,
        rentPayer: i.relayer,
      }),
    );
  ixs.push(
    await getQuickRequestDealInstructionAsync({
      signer: i.session,
      payer: noop(i.relayer),
      playerAccount: i.playerAccount,
      cardSet: i.cardSet,
      quickDeal: i.quickDeal,
      count: i.count,
    }),
  );
  return relayTx(i.relayer, ixs);
}

export interface PredictTxInput {
  session: TransactionSigner;
  relayer: Address;
  playerAccount: Address;
  quickDeal: Address;
  cardSet: Address;
  /** Position of the card in the deal (0..count), not the leaf index. */
  cardIndex: number;
  side: Side;
}

/** `quick_predict` alone, signed by the session key, for `POST /v1/relay/quick`. */
export async function buildPredictTx(i: PredictTxInput): Promise<string> {
  const c = await gameConfig();
  const ix = await getQuickPredictInstructionAsync({
    signer: i.session,
    houseToken: c.houseToken,
    playerAccount: i.playerAccount,
    quickDeal: i.quickDeal,
    cardSet: i.cardSet,
    cardIndex: i.cardIndex,
    side: sideCode(i.side),
  });
  return relayTx(i.relayer, [ix]);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls devnet until the tx is confirmed; throws on a program error or after `timeoutMs`. */
export async function confirm(signature: Signature, timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const s = (await rpc.getSignatureStatuses([signature]).send()).value[0];
    if (s?.err) throw new Error(`The transaction failed on Solana (${JSON.stringify(s.err)}).`);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return;
    await sleep(1000);
  }
  throw new Error("The transaction was sent but not confirmed yet. Check it on Explorer.");
}

/** Signs with the wallet as fee payer (it pays SOL) and sends to devnet. Returns the signature. */
export async function sendWithWallet(
  wallet: TransactionSigner,
  ixs: Instruction[],
): Promise<Signature> {
  // "finalized", not "confirmed": the public devnet RPC is many nodes behind a load balancer, and
  // a just-confirmed blockhash can be unknown to the node the relayer sends through
  // ("BlockhashNotFound"). A finalized one is known everywhere and still valid for about a minute.
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "finalized" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(wallet, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  let signature: Signature;
  if (canPartiallySign(wallet)) {
    const signed = await signTransactionMessageWithSigners(message);
    signature = getSignatureFromTransaction(signed);
    await rpc
      .sendTransaction(getBase64EncodedWireTransaction(signed), {
        encoding: "base64",
        preflightCommitment: "confirmed",
      })
      .send();
  } else {
    const bytes = await signAndSendTransactionMessageWithSigners(message);
    signature = getBase58Decoder().decode(bytes) as Signature;
  }
  await confirm(signature);
  return signature;
}

/** `withdraw` from the player account to the wallet's tUSDC account. The main wallet signs and pays. */
export async function withdraw(wallet: TransactionSigner, amount: bigint): Promise<Signature> {
  const c = await gameConfig();
  const ix = await getWithdrawInstructionAsync({
    owner: wallet,
    mint: c.mint,
    destination: await findAta(wallet.address, c.mint),
    poolToken: c.poolToken,
    amount,
  });
  return sendWithWallet(wallet, [ix]);
}

/**
 * `set_session` alone for `POST /v1/relay/session`: fee payer = relayer, signed by the wallet.
 * Renews the session of an existing PlayerAccount with no SOL and no tUSDC in the wallet.
 */
export async function buildSessionTx(
  wallet: TransactionSigner,
  relayer: Address,
  sessionKey: Address,
  expiry: bigint,
): Promise<string> {
  const ix = await getSetSessionInstructionAsync({
    owner: wallet,
    sessionKey,
    expiry,
    limit: SESSION_LIMIT,
  });
  return relayTx(relayer, [ix]);
}

/**
 * `withdraw` alone for `POST /v1/relay/withdraw`: fee payer = relayer, signed by the wallet, to
 * the wallet's own tUSDC account (which must already exist).
 */
export async function buildWithdrawTx(
  wallet: TransactionSigner,
  relayer: Address,
  amount: bigint,
): Promise<string> {
  const c = await gameConfig();
  const ix = await getWithdrawInstructionAsync({
    owner: wallet,
    mint: c.mint,
    destination: await findAta(wallet.address, c.mint),
    poolToken: c.poolToken,
    amount,
  });
  return relayTx(relayer, [ix]);
}

/** `set_session` alone, paid by the wallet: renews the session without moving tUSDC. */
export async function setSessionWithWallet(
  wallet: TransactionSigner,
  sessionKey: Address,
  expiry: bigint,
): Promise<Signature> {
  const ix = await getSetSessionInstructionAsync({
    owner: wallet,
    sessionKey,
    expiry,
    limit: SESSION_LIMIT,
  });
  return sendWithWallet(wallet, [ix]);
}
