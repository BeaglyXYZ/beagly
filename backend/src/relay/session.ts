import {
  BEAGLY_PROGRAM_ADDRESS,
  fetchMaybePlayerAccount,
  findPlayerAccountPda,
  getSetSessionInstructionAsync,
  getSetSessionInstructionDataDecoder,
  SET_SESSION_DISCRIMINATOR,
} from "@beagly/client";
import type { RelaySessionResponse } from "@beagly/shared";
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
import type { Sql } from "../data/db.ts";
import { checkSession, type SponsoredStatus, startsWith, statusAfterError } from "./deposit.ts";
import { account, matchInstructions } from "./quick.ts";
import { type DecodedRelayTx, RelayError } from "./validate.ts";

export interface SessionLimits {
  sessionWalletMaxPerDay: number;
  sessionIpMaxPerDay: number;
  sessionMaxPerDay: number;
}

export const DEFAULT_SESSION_LIMITS: SessionLimits = {
  sessionWalletMaxPerDay: 3,
  sessionIpMaxPerDay: 10,
  sessionMaxPerDay: 1000,
};

const DAY = 86_400;

const unexpected = (message: string) => new RelayError(403, "unexpected_instruction", message);

/** Shape only: exactly one `set_session` with readable data. */
export function readSessionTx(ixs: Instruction[]) {
  const [ix] = ixs;
  if (ixs.length !== 1 || !ix || !startsWith(ix.data, SET_SESSION_DISCRIMINATOR))
    throw unexpected("Send set_session only.");
  const owner = account(ix, 0);
  if (!owner) throw unexpected("Accounts are missing.");
  const decoder = getSetSessionInstructionDataDecoder();
  if (ix.data?.length !== decoder.fixedSize)
    throw unexpected("The instruction data cannot be read.");
  const s = decoder.decode(ix.data);
  return { owner, sessionKey: s.sessionKey, expiry: s.expiry, limit: s.limit };
}

export interface SessionDeps {
  rpc: Rpc<SolanaRpcApi>;
  relayer: KeyPairSigner;
  game: Sql;
  limits: SessionLimits;
  now: () => number;
  log: (line: string) => void;
  decode: (wire: string) => Promise<DecodedRelayTx>;
  cosign: (tx: Transaction, label: string) => Promise<Signature>;
}

/**
 * Sponsored `set_session` for a player whose SOL and tUSDC are all in the PlayerAccount, so the
 * deposit route (which needs tUSDC in the wallet) cannot renew the session key.
 */
export function createSessionRelay(deps: SessionDeps) {
  const { rpc, game, limits } = deps;
  const relayer = deps.relayer.address;

  async function reserve(row: { wallet: Address; ip: string }, signature: Signature) {
    const at = deps.now();
    const dayStart = at - (at % DAY);
    await game.begin(async (sql) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('beagly:relay-session'))`;
      const [n] = await sql`
        SELECT
          count(*) FILTER (WHERE wallet = ${row.wallet})::int AS wallet,
          count(*) FILTER (WHERE ip = ${row.ip})::int AS ip,
          count(*)::int AS day
        FROM sponsored_sessions WHERE status <> 'rejected' AND created_at >= ${dayStart}`;
      if (Number(n?.wallet) >= limits.sessionWalletMaxPerDay)
        throw new RelayError(429, "wallet_limit", "Too many sponsored session renewals today.");
      if (Number(n?.ip) >= limits.sessionIpMaxPerDay)
        throw new RelayError(
          429,
          "ip_limit",
          "Too many sponsored sessions from this network today.",
        );
      if (Number(n?.day) >= limits.sessionMaxPerDay)
        throw new RelayError(
          429,
          "daily_cap",
          "Today's sponsored sessions are used up. Try again tomorrow.",
        );
      const inserted = await sql`
        INSERT INTO sponsored_sessions (wallet, ip, signature, status, created_at)
        VALUES (${row.wallet}, ${row.ip}, ${signature}, 'pending', ${at})
        ON CONFLICT (signature) DO NOTHING RETURNING id`;
      if (inserted.length === 0)
        throw new RelayError(409, "in_flight", "This transaction was already sent.");
    });
  }

  async function settle(signature: string, status: SponsoredStatus) {
    await game`UPDATE sponsored_sessions SET status = ${status} WHERE signature = ${signature}`;
  }

  async function session(wire: string, ip: string): Promise<RelaySessionResponse> {
    const decoded = await deps.decode(wire);
    const s = readSessionTx(decoded.instructions);
    checkSession(s, relayer, deps.now());
    const expected = await getSetSessionInstructionAsync({
      owner: createNoopSigner(s.owner),
      sessionKey: s.sessionKey,
      expiry: s.expiry,
      limit: s.limit,
    });
    if (!matchInstructions(decoded.instructions, [expected], relayer, decoded.signers))
      throw unexpected("This is not a set_session signed by the account owner.");
    const [playerAccount] = await findPlayerAccountPda({ owner: s.owner });
    const p = await fetchMaybePlayerAccount(rpc, playerAccount, { commitment: "confirmed" });
    if (!p.exists)
      throw new RelayError(404, "no_account", "No player account yet. Make a deposit first.");
    if (p.programAddress !== BEAGLY_PROGRAM_ADDRESS || p.data.owner !== s.owner)
      throw new RelayError(403, "not_your_account", "No player account at this address.");
    const signature = getSignatureFromTransaction(
      (await partiallySignTransaction([deps.relayer.keyPair], decoded.transaction)) as Parameters<
        typeof getSignatureFromTransaction
      >[0],
    );
    await reserve({ wallet: s.owner, ip }, signature);
    let status: SponsoredStatus = "unknown";
    try {
      await deps.cosign(decoded.transaction, "set_session");
      status = "confirmed";
    } catch (e) {
      status = await statusAfterError(rpc, e, signature);
      throw e;
    } finally {
      await settle(signature, status);
    }
    deps.log(`relay session: ${s.owner} renewed ${signature}`);
    return { signature, playerAccount, expiry: Number(s.expiry) };
  }

  return { session };
}
