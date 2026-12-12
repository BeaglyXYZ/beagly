// Session keys: a browser keypair registered onchain that may only place predictions from the
// player's internal balance, within a limit and before an expiry. It can never withdraw.
import {
  type Address,
  createKeyPairSignerFromPrivateKeyBytes,
  type Instruction,
  type KeyPairSigner,
  type TransactionSigner,
} from "@solana/kit";
import {
  findPoolTokenPda,
  getDepositInstructionAsync,
  getSetSessionInstructionAsync,
  type PlayerAccount,
} from "./generated/index.ts";

/** Longest session the program accepts (7 days). */
export const MAX_SESSION_SECS = 7n * 24n * 3600n;

export interface SessionKey {
  signer: KeyPairSigner;
  /** 32-byte Ed25519 private key; store it (e.g. IndexedDB) to restore the signer. */
  privateKey: Uint8Array;
}

/** Fresh session key whose private bytes can be stored by the app. */
export const createSessionKey = async (): Promise<SessionKey> => {
  const privateKey = crypto.getRandomValues(new Uint8Array(32));
  return { signer: await createKeyPairSignerFromPrivateKeyBytes(privateKey), privateKey };
};

export const restoreSessionKey = (privateKey: Uint8Array): Promise<KeyPairSigner> =>
  createKeyPairSignerFromPrivateKeyBytes(privateKey);

/** Unix expiry `hours` from `nowSecs`, capped at the program maximum. */
export const sessionExpiry = (nowSecs: bigint, hours = 24): bigint => {
  const secs = BigInt(Math.round(hours * 3600));
  return nowSecs + (secs < MAX_SESSION_SECS ? secs : MAX_SESSION_SECS);
};

/** Mirrors `PlayerAccount::authorize_prediction` for the session key (the owner is always allowed). */
export const canSessionPredict = (
  account: Pick<PlayerAccount, "sessionKey" | "sessionExpiry" | "sessionLimit" | "sessionSpent">,
  key: Address,
  amount: bigint,
  nowSecs: bigint,
): boolean =>
  account.sessionKey === key &&
  nowSecs < account.sessionExpiry &&
  account.sessionSpent + amount <= account.sessionLimit;

export interface DepositWithSessionInput {
  owner: TransactionSigner;
  /** Pays fees and the player account's rent: the relayer. */
  payer: TransactionSigner;
  mint: Address;
  ownerToken: Address;
  amount: bigint;
  sessionKey: Address;
  expiry: bigint;
  limit: bigint;
  tokenProgram?: Address;
}

/**
 * `deposit` + `set_session` for one transaction: the wallet signs once, then the session key
 * plays without popups.
 */
export const getDepositWithSessionInstructions = async (
  input: DepositWithSessionInput,
): Promise<[Instruction, Instruction]> => {
  const [poolToken] = await findPoolTokenPda();
  const deposit = await getDepositInstructionAsync({
    owner: input.owner,
    payer: input.payer,
    mint: input.mint,
    ownerToken: input.ownerToken,
    poolToken,
    amount: input.amount,
    ...(input.tokenProgram ? { tokenProgram: input.tokenProgram } : {}),
  });
  const setSession = await getSetSessionInstructionAsync({
    owner: input.owner,
    sessionKey: input.sessionKey,
    expiry: input.expiry,
    limit: input.limit,
  });
  return [deposit, setSession];
};
