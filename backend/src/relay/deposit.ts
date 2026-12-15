import {
  BEAGLY_PROGRAM_ADDRESS,
  DEPOSIT_DISCRIMINATOR,
  fetchMaybePlayerAccount,
  findPlayerAccountPda,
  getDepositInstructionAsync,
  getDepositInstructionDataDecoder,
  getPlayerAccountSize,
  getSetSessionInstructionAsync,
  getSetSessionInstructionDataDecoder,
  MAX_SESSION_SECS,
  SET_SESSION_DISCRIMINATOR,
} from "@beagly/client";
import type { RelayDepositResponse } from "@beagly/shared";
import {
  type Address,
  createNoopSigner,
  getSignatureFromTransaction,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransaction,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
  type Transaction,
} from "@solana/kit";
import {
  fetchMaybeToken,
  findAssociatedTokenPda,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import type { Sql } from "../data/db.ts";
import { account, matchInstructions } from "./quick.ts";
import { type DecodedRelayTx, RelayError } from "./validate.ts";

export interface DepositLimits {
  depositIpMaxPerDay: number;
  depositWalletMaxPerDay: number;
  depositMaxCreationsPerDay: number;
  depositMaxTopUpsPerDay: number;
  minRelayerLamports: bigint;
}

export const DEFAULT_DEPOSIT_LIMITS: DepositLimits = {
  depositIpMaxPerDay: 10,
  depositWalletMaxPerDay: 3,
  depositMaxCreationsPerDay: 300,
  depositMaxTopUpsPerDay: 1000,
  minRelayerLamports: 50_000_000n,
};

export interface DepositArgs {
  owner: Address;
  relayer: Address;
  mint: Address;
  poolToken: Address;
  ownerToken: Address;
  amount: bigint;
  sessionKey: Address;
  expiry: bigint;
  limit: bigint;
}

const DAY = 86_400;
/** A session must outlive the trip to the chain, or the program refuses it after the fee is paid. */
export const MIN_SESSION_SECS = 60;
/**
 * A blockhash is valid for 150 blocks after the block that made it. The client's blockhash is no
 * newer than the current height, so `height + 150` at reservation is a safe upper bound.
 */
const BLOCKHASH_BLOCKS = 150n;
const FEE_MARGIN = 20_000n;

const unexpected = (message: string) => new RelayError(403, "unexpected_instruction", message);

export const startsWith = (data: ArrayLike<number> | undefined, prefix: ArrayLike<number>) =>
  !!data && data.length >= prefix.length && Array.from(prefix).every((b, i) => data[i] === b);

/** Shape only: `deposit` then `set_session`, nothing else; the relayer is neither owner nor session key. */
export function readDepositTx(ixs: Instruction[], relayer: Address) {
  const [deposit, session] = ixs;
  if (
    ixs.length !== 2 ||
    !deposit ||
    !session ||
    !startsWith(deposit.data, DEPOSIT_DISCRIMINATOR) ||
    !startsWith(session.data, SET_SESSION_DISCRIMINATOR)
  )
    throw unexpected("Send deposit + set_session only.");
  const owner = account(deposit, 0);
  if (!owner) throw unexpected("Accounts are missing.");
  let amount: bigint;
  let s: ReturnType<ReturnType<typeof getSetSessionInstructionDataDecoder>["decode"]>;
  try {
    const depositDecoder = getDepositInstructionDataDecoder();
    const sessionDecoder = getSetSessionInstructionDataDecoder();
    if (
      deposit.data?.length !== depositDecoder.fixedSize ||
      session.data?.length !== sessionDecoder.fixedSize
    )
      throw new Error("size");
    amount = depositDecoder.decode(deposit.data).amount;
    s = sessionDecoder.decode(session.data);
  } catch {
    throw unexpected("The instruction data cannot be read.");
  }
  if (owner === relayer || s.sessionKey === relayer)
    throw unexpected("The relayer cannot be the owner or the session key.");
  return { owner, amount, sessionKey: s.sessionKey, expiry: s.expiry, limit: s.limit };
}

/** The pair the relayer is willing to sign, rebuilt from Config and the owner's ATA. */
export const expectedDepositWithSession = async (a: DepositArgs): Promise<Instruction[]> => [
  await getDepositInstructionAsync({
    owner: createNoopSigner(a.owner),
    payer: createNoopSigner(a.relayer),
    mint: a.mint,
    ownerToken: a.ownerToken,
    poolToken: a.poolToken,
    amount: a.amount,
  }),
  await getSetSessionInstructionAsync({
    owner: createNoopSigner(a.owner),
    sessionKey: a.sessionKey,
    expiry: a.expiry,
    limit: a.limit,
  }),
];

/**
 * `rejected`: never landed, so the relayer paid nothing (simulation refused it, or it expired);
 * the only status that does not count. `failed`: landed with an error, the relayer paid the fee.
 */
export type SponsoredStatus = "confirmed" | "failed" | "unknown" | "rejected";
type Status = SponsoredStatus;

/**
 * Session rules of every sponsored `set_session`: the relayer is neither owner nor session key,
 * the session key is not the owner (the program refuses it after the fee is paid), and the
 * expiry is between `MIN_SESSION_SECS` and 7 days from now.
 */
export function checkSession(
  s: { owner: Address; sessionKey: Address; expiry: bigint },
  relayer: Address,
  now: number,
) {
  if (s.owner === relayer || s.sessionKey === relayer)
    throw unexpected("The relayer cannot be the owner or the session key.");
  if (s.sessionKey === s.owner)
    throw new RelayError(403, "bad_session", "The session key cannot be your wallet.");
  const at = BigInt(now);
  if (s.expiry < at + BigInt(MIN_SESSION_SECS) || s.expiry > at + MAX_SESSION_SECS)
    throw new RelayError(
      403,
      "bad_session",
      `The session key must expire between ${MIN_SESSION_SECS} s and 7 days from now.`,
    );
}

/** What the chain says about a signature; null = not seen (yet). Throws on an RPC error. */
export async function onchainStatus(
  rpc: Rpc<SolanaRpcApi>,
  signature: string,
): Promise<Status | null> {
  const s = (
    await rpc
      .getSignatureStatuses([signature as Signature], { searchTransactionHistory: true })
      .send()
  ).value[0];
  if (!s) return null;
  return s.err ? "failed" : "confirmed";
}

/** The status after cosign threw: only what is certain, else `unknown` for reconcile. */
export async function statusAfterError(
  rpc: Rpc<SolanaRpcApi>,
  e: unknown,
  signature: string,
): Promise<Status> {
  if (e instanceof RelayError && e.stage === "landed") return "failed";
  if (e instanceof RelayError && e.stage === "unsent") return "rejected";
  return (await onchainStatus(rpc, signature).catch(() => null)) ?? "unknown";
}

export interface DepositDeps {
  rpc: Rpc<SolanaRpcApi>;
  relayer: KeyPairSigner;
  game: Sql;
  limits: DepositLimits;
  now: () => number;
  log: (line: string) => void;
  decode: (wire: string) => Promise<DecodedRelayTx>;
  config: () => Promise<{ mint: Address; poolToken: Address }>;
  cosign: (tx: Transaction, label: string) => Promise<Signature>;
}

export function createDepositRelay(deps: DepositDeps) {
  const { rpc, game, limits } = deps;
  const relayer = deps.relayer.address;
  const inflight = new Map<Address, Promise<RelayDepositResponse>>();
  let rentCache: Promise<bigint> | null = null;
  const accountRent = () => {
    rentCache ??= rpc
      .getMinimumBalanceForRentExemption(BigInt(getPlayerAccountSize()))
      .send()
      .catch((e) => {
        rentCache = null;
        throw e;
      });
    return rentCache;
  };

  const onchain = (signature: string) => onchainStatus(rpc, signature);

  async function settle(signature: string, status: Status, wallet: string, playerAccount: string) {
    await game`UPDATE sponsored_deposits SET status = ${status} WHERE signature = ${signature}`;
    if (status === "confirmed")
      await game`
        INSERT INTO players (wallet, player_account) VALUES (${wallet}, ${playerAccount})
        ON CONFLICT (wallet) DO UPDATE SET last_seen_at = now()`;
  }

  /**
   * Rows left `pending` (process died) or `unknown` (confirm timed out) are settled from the
   * chain: a landed tx becomes `confirmed` (and writes the players row) or `failed` (keeps
   * counting); a tx not seen becomes `rejected` only once the block height has passed its
   * `last_valid_block_height`, so it can never land. An RPC error leaves the row as it is.
   */
  async function reconcile(): Promise<number> {
    const rows = await game`
      SELECT signature, wallet, player_account, last_valid_block_height FROM sponsored_deposits
      WHERE status IN ('pending', 'unknown') ORDER BY id LIMIT 50`;
    let settled = 0;
    for (const r of rows) {
      try {
        let status = await onchain(r.signature);
        if (!status) {
          const height = await rpc.getBlockHeight({ commitment: "finalized" }).send();
          if (height <= BigInt(r.last_valid_block_height)) continue;
          status = (await onchain(r.signature)) ?? "rejected";
        }
        await settle(r.signature, status, r.wallet, r.player_account);
        settled++;
        deps.log(`relay deposit: reconciled ${r.signature} as ${status}`);
      } catch (e) {
        deps.log(`relay deposit: reconcile ${r.signature} skipped: ${(e as Error).message}`);
      }
    }
    return settled;
  }

  let lastReconcile = 0;
  async function reconcileSoon() {
    if (Date.now() - lastReconcile < 30_000) return;
    lastReconcile = Date.now();
    await reconcile().catch((e: unknown) =>
      deps.log(`relay deposit: reconcile failed: ${(e as Error).message}`),
    );
  }

  async function reserve(
    row: { wallet: Address; ip: string; playerAccount: Address; amount: bigint },
    creates: boolean,
    signature: Signature,
  ) {
    const at = deps.now();
    const rent = creates ? await accountRent() : 0n;
    const { value: lamports } = await rpc.getBalance(relayer, { commitment: "confirmed" }).send();
    const lastValid =
      (await rpc.getBlockHeight({ commitment: "confirmed" }).send()) + BLOCKHASH_BLOCKS;
    await game.begin(async (sql) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('beagly:relay-deposit'))`;
      const [n] = await sql`
        SELECT
          count(*) FILTER (WHERE wallet = ${row.wallet} AND creates_account
            AND status IN ('pending', 'confirmed', 'unknown'))::int AS created,
          count(*) FILTER (WHERE wallet = ${row.wallet} AND created_at > ${at - DAY})::int AS wallet,
          count(*) FILTER (WHERE ip = ${row.ip} AND created_at > ${at - DAY})::int AS ip,
          count(*) FILTER (WHERE creates_account AND created_at > ${at - DAY})::int AS day,
          count(*) FILTER (WHERE NOT creates_account AND created_at > ${at - DAY})::int AS topups,
          count(*) FILTER (WHERE creates_account AND status IN ('pending', 'unknown'))::int AS open
        FROM sponsored_deposits WHERE status <> 'rejected'`;
      if (creates && Number(n?.created) > 0)
        throw new RelayError(
          409,
          "already_sponsored",
          "This wallet's player account was already paid for once. Deposit with your own SOL.",
        );
      if (Number(n?.wallet) >= limits.depositWalletMaxPerDay)
        throw new RelayError(
          429,
          "wallet_limit",
          "Too many sponsored deposits for this wallet today.",
        );
      if (Number(n?.ip) >= limits.depositIpMaxPerDay)
        throw new RelayError(
          429,
          "ip_limit",
          "Too many sponsored deposits from this network today.",
        );
      if (creates && Number(n?.day) >= limits.depositMaxCreationsPerDay)
        throw new RelayError(
          429,
          "daily_cap",
          "Today's sponsored player accounts are used up. Try again tomorrow.",
        );
      if (!creates && Number(n?.topups) >= limits.depositMaxTopUpsPerDay)
        throw new RelayError(
          429,
          "daily_cap",
          "Today's sponsored deposits are used up. Try again tomorrow.",
        );
      const open = creates ? BigInt(Number(n?.open) + 1) * rent : 0n;
      if (lamports < open + FEE_MARGIN + limits.minRelayerLamports)
        throw new RelayError(503, "relayer_low_sol", "The game sponsor is out of SOL. Try later.");
      await sql`
        INSERT INTO sponsored_deposits
          (wallet, ip, player_account, amount, creates_account, signature, status, created_at,
           last_valid_block_height)
        VALUES (${row.wallet}, ${row.ip}, ${row.playerAccount}, ${row.amount.toString()},
          ${creates}, ${signature}, 'pending', ${at}, ${lastValid.toString()})`;
    });
  }

  async function run(decoded: DecodedRelayTx, ip: string): Promise<RelayDepositResponse> {
    const d = readDepositTx(decoded.instructions, relayer);
    checkSession(d, relayer, deps.now());
    await reconcileSoon();
    const c = await deps.config();
    const [ownerToken] = await findAssociatedTokenPda({
      owner: d.owner,
      mint: c.mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const expected = await expectedDepositWithSession({
      ...d,
      relayer,
      mint: c.mint,
      poolToken: c.poolToken,
      ownerToken,
    });
    if (!matchInstructions(decoded.instructions, expected, relayer, decoded.signers))
      throw unexpected(
        "This is not a deposit from your tUSDC account with the relayer paying the rent.",
      );
    const token = await fetchMaybeToken(rpc, ownerToken, { commitment: "confirmed" });
    if (
      !token.exists ||
      token.programAddress !== TOKEN_PROGRAM_ADDRESS ||
      token.data.mint !== c.mint ||
      token.data.owner !== d.owner ||
      token.data.amount === 0n
    )
      throw new RelayError(403, "no_tusdc", "Claim tUSDC from the faucet first.");
    const [playerAccount] = await findPlayerAccountPda({ owner: d.owner });
    const existing = await fetchMaybePlayerAccount(rpc, playerAccount, { commitment: "confirmed" });
    if (existing.exists && existing.programAddress !== BEAGLY_PROGRAM_ADDRESS)
      throw new RelayError(403, "not_your_account", "No player account at this address.");
    const creates = !existing.exists;
    const signature = getSignatureFromTransaction(
      (await partiallySignTransaction([deps.relayer.keyPair], decoded.transaction)) as Parameters<
        typeof getSignatureFromTransaction
      >[0],
    );
    await reserve({ wallet: d.owner, ip, playerAccount, amount: d.amount }, creates, signature);
    let status: Status = "unknown";
    try {
      await deps.cosign(decoded.transaction, "deposit");
      status = "confirmed";
    } catch (e) {
      status = await statusAfterError(rpc, e, signature);
      throw e;
    } finally {
      await settle(signature, status, d.owner, playerAccount);
    }
    deps.log(`relay deposit: ${d.owner} ${creates ? "created" : "topped up"} ${signature}`);
    return { signature, playerAccount, createdAccount: creates };
  }

  async function deposit(wire: string, ip: string): Promise<RelayDepositResponse> {
    const decoded = await deps.decode(wire);
    const first = decoded.instructions[0];
    const owner = first ? account(first, 0) : null;
    if (!owner || !decoded.signers.includes(owner)) return run(decoded, ip);
    const running = inflight.get(owner);
    if (running) return running;
    const p = run(decoded, ip).finally(() => inflight.delete(owner));
    inflight.set(owner, p);
    return p;
  }

  return { deposit, reconcile };
}
