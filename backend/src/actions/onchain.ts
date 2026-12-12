// Devnet reads for the Daily Challenge: the published `CardSet` (root, leaf count, publish time)
// and a recent blockhash for the pick transaction. Read-only; nothing here signs or sends.
import { CardSetKind, fetchMaybeCardSet, findCardSetPda } from "@beagly/client";
import { type Address, address, createSolanaRpc } from "@solana/kit";
import type { OnchainReader, OnchainSet } from "./source.ts";

const TIMEOUT_MS = 5_000;
const hex = (b: ArrayLike<number>) => Buffer.from(Uint8Array.from(b)).toString("hex");

export interface Blockhash {
  blockhash: string;
  lastValidBlockHeight: bigint;
}

export type BlockhashSource = () => Promise<Blockhash>;

/**
 * Latest blockhash, shared for 10 s so a burst of picks makes one RPC call (a blockhash stays
 * valid for about a minute, and the spec lets the client replace it on an unsigned transaction).
 */
export function rpcBlockhash(rpcUrl: string, ttlMs = 10_000): BlockhashSource {
  const rpc = createSolanaRpc(rpcUrl);
  let cached: { at: number; value: Promise<Blockhash> } | undefined;
  return () => {
    if (cached && Date.now() - cached.at < ttlMs) return cached.value;
    const value = rpc
      .getLatestBlockhash({ commitment: "confirmed" })
      .send({ abortSignal: AbortSignal.timeout(TIMEOUT_MS) })
      .then((r) => r.value);
    cached = { at: Date.now(), value };
    value.catch(() => {
      if (cached?.value === value) cached = undefined;
    });
    return value;
  };
}

/** Reads `CardSet` PDAs, cached for a minute (the account only changes when a set is published). */
export function rpcCardSetReader(rpcUrl: string, programId?: string): OnchainReader {
  const rpc = createSolanaRpc(rpcUrl);
  const program = programId ? (address(programId) as Address) : undefined;
  const cache = new Map<number, { at: number; value: OnchainSet | null }>();
  return {
    async cardSet(setId) {
      const hit = cache.get(setId);
      if (hit && Date.now() - hit.at < 60_000) return hit.value;
      const [pda] = await findCardSetPda(setId, program);
      const acc = await fetchMaybeCardSet(rpc, pda, {
        abortSignal: AbortSignal.timeout(TIMEOUT_MS),
        commitment: "confirmed",
      });
      const value: OnchainSet | null = acc.exists
        ? {
            address: pda,
            root: hex(acc.data.merkleRoot),
            leafCount: acc.data.leafCount,
            publishedAt: Number(acc.data.publishedAt),
            kind: CardSetKind[acc.data.kind],
          }
        : null;
      cache.set(setId, { at: Date.now(), value });
      return value;
    },
  };
}
