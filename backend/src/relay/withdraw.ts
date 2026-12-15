import {
  BEAGLY_PROGRAM_ADDRESS,
  fetchMaybePlayerAccount,
  findPlayerAccountPda,
  getWithdrawInstructionAsync,
  getWithdrawInstructionDataDecoder,
  WITHDRAW_DISCRIMINATOR,
} from "@beagly/client";
import type { RelayWithdrawResponse } from "@beagly/shared";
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
import { type SponsoredStatus, startsWith, statusAfterError } from "./deposit.ts";
import { account, matchInstructions } from "./quick.ts";
import { type DecodedRelayTx, RelayError } from "./validate.ts";

export interface WithdrawLimits {
  withdrawWalletMaxPerDay: number;
  withdrawIpMaxPerDay: number;
  withdrawMaxPerDay: number;
}

export const DEFAULT_WITHDRAW_LIMITS: WithdrawLimits = {
  withdrawWalletMaxPerDay: 3,
  withdrawIpMaxPerDay: 10,
  withdrawMaxPerDay: 1000,
};

const DAY = 86_400;
/** Account order of `withdraw`: owner, config, player_account, mint, destination, pool_token, token_program. */
const DESTINATION = 4;

const unexpected = (message: string) => new RelayError(403, "unexpected_instruction", message);

/** Shape only: exactly one `withdraw` with readable data. */
export function readWithdrawTx(ixs: Instruction[]) {
  const [ix] = ixs;
  if (ixs.length !== 1 || !ix || !startsWith(ix.data, WITHDRAW_DISCRIMINATOR))
    throw unexpected("Send withdraw only.");
  const owner = account(ix, 0);
  const destination = account(ix, DESTINATION);
  if (!owner || !destination) throw unexpected("Accounts are missing.");
  const decoder = getWithdrawInstructionDataDecoder();
  if (ix.data?.length !== decoder.fixedSize)
    throw unexpected("The instruction data cannot be read.");
  return { owner, destination, amount: decoder.decode(ix.data).amount };
}

export interface WithdrawDeps {
  rpc: Rpc<SolanaRpcApi>;
  relayer: KeyPairSigner;
  game: Sql;
  limits: WithdrawLimits;
  now: () => number;
  log: (line: string) => void;
  config: () => Promise<{ mint: Address; poolToken: Address }>;
  decode: (wire: string) => Promise<DecodedRelayTx>;
  cosign: (tx: Transaction, label: string) => Promise<Signature>;
}

/**
 * Sponsored `withdraw` for a player with no SOL: tUSDC leaves the PlayerAccount only for the
 * owner's own tUSDC account (ATA of the configured mint), and only with the owner's signature.
 */
export function createWithdrawRelay(deps: WithdrawDeps) {
  const { rpc, game, limits } = deps;
  const relayer = deps.relayer.address;

  async function reserve(row: { wallet: Address; ip: string }, signature: Signature) {
    const at = deps.now();
    const dayStart = at - (at % DAY);
    await game.begin(async (sql) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('beagly:relay-withdraw'))`;
      const [n] = await sql`
        SELECT
          count(*) FILTER (WHERE wallet = ${row.wallet})::int AS wallet,
          count(*) FILTER (WHERE ip = ${row.ip})::int AS ip,
          count(*)::int AS day
        FROM sponsored_withdrawals WHERE status <> 'rejected' AND created_at >= ${dayStart}`;
      if (Number(n?.wallet) >= limits.withdrawWalletMaxPerDay)
        throw new RelayError(429, "wallet_limit", "Too many sponsored withdrawals today.");
      if (Number(n?.ip) >= limits.withdrawIpMaxPerDay)
        throw new RelayError(
          429,
          "ip_limit",
          "Too many sponsored withdrawals from this network today.",
        );
      if (Number(n?.day) >= limits.withdrawMaxPerDay)
        throw new RelayError(
          429,
          "daily_cap",
          "Today's sponsored withdrawals are used up. Try again tomorrow.",
        );
      const inserted = await sql`
        INSERT INTO sponsored_withdrawals (wallet, ip, signature, status, created_at)
        VALUES (${row.wallet}, ${row.ip}, ${signature}, 'pending', ${at})
        ON CONFLICT (signature) DO NOTHING RETURNING id`;
      if (inserted.length === 0)
        throw new RelayError(409, "in_flight", "This transaction was already sent.");
    });
  }

  async function settle(signature: string, status: SponsoredStatus) {
    await game`UPDATE sponsored_withdrawals SET status = ${status} WHERE signature = ${signature}`;
  }

  async function withdraw(wire: string, ip: string): Promise<RelayWithdrawResponse> {
    const decoded = await deps.decode(wire);
    const w = readWithdrawTx(decoded.instructions);
    if (w.owner === relayer) throw unexpected("The relayer cannot be the owner.");
    const c = await deps.config();
    const [ownerToken] = await findAssociatedTokenPda({
      owner: w.owner,
      mint: c.mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    if (w.destination !== ownerToken)
      throw new RelayError(403, "bad_destination", "Withdraw to your own tUSDC account only.");
    const expected = await getWithdrawInstructionAsync({
      owner: createNoopSigner(w.owner),
      mint: c.mint,
      destination: ownerToken,
      poolToken: c.poolToken,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      amount: w.amount,
    });
    if (!matchInstructions(decoded.instructions, [expected], relayer, decoded.signers))
      throw unexpected("This is not a withdraw to your tUSDC account signed by the account owner.");
    const [playerAccount] = await findPlayerAccountPda({ owner: w.owner });
    const p = await fetchMaybePlayerAccount(rpc, playerAccount, { commitment: "confirmed" });
    if (!p.exists)
      throw new RelayError(404, "no_account", "No player account yet. Make a deposit first.");
    if (p.programAddress !== BEAGLY_PROGRAM_ADDRESS || p.data.owner !== w.owner)
      throw new RelayError(403, "not_your_account", "No player account at this address.");
    if (w.amount === 0n || w.amount > p.data.balance)
      throw new RelayError(403, "bad_amount", "Withdraw more than 0 and at most your balance.");
    const token = await fetchMaybeToken(rpc, ownerToken, { commitment: "confirmed" });
    if (!token.exists)
      throw new RelayError(
        409,
        "no_token_account",
        "Your wallet has no tUSDC account yet. Claim from the faucet once to create it.",
      );
    if (
      token.programAddress !== TOKEN_PROGRAM_ADDRESS ||
      token.data.mint !== c.mint ||
      token.data.owner !== w.owner
    )
      throw new RelayError(403, "bad_destination", "Withdraw to your own tUSDC account only.");
    const signature = getSignatureFromTransaction(
      (await partiallySignTransaction([deps.relayer.keyPair], decoded.transaction)) as Parameters<
        typeof getSignatureFromTransaction
      >[0],
    );
    await reserve({ wallet: w.owner, ip }, signature);
    let status: SponsoredStatus = "unknown";
    try {
      await deps.cosign(decoded.transaction, "withdraw");
      status = "confirmed";
    } catch (e) {
      status = await statusAfterError(rpc, e, signature);
      throw e;
    } finally {
      await settle(signature, status);
    }
    deps.log(`relay withdraw: ${w.owner} ${w.amount} ${signature}`);
    return { signature, playerAccount, destination: ownerToken, amount: w.amount.toString() };
  }

  return { withdraw };
}
