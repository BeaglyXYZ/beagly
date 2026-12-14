// "Verified on Solana" check (issue #36): redo the card's hashes in the browser with
// @beagly/shared and compare the result with the CardSet account read from devnet with
// @beagly/client. No wallet, one RPC call (getAccountInfo).
import { decodeCardSet, findCardSetPda } from "@beagly/client";
import type { Reveal } from "@beagly/shared";
import { addressBytes, cardMetaHash, leafHash, nodeHash, rootFromProof } from "@beagly/shared";
import { type Address, address, createSolanaRpc, fetchEncodedAccount } from "@solana/kit";
import { PROGRAM_ID, RPC_URL } from "./env";

export const toHex = (b: Uint8Array | ArrayLike<number>) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export const fromHex = (h: string) => {
  if (!/^([0-9a-f]{2})*$/i.test(h)) throw new Error("not hex");
  return Uint8Array.from(h.match(/../g) ?? [], (x) => Number.parseInt(x, 16));
};

/** One line of the check: what was compared and whether it held. */
export interface Check {
  label: string;
  ok: boolean;
}

export interface VerifyMatch {
  status: "match" | "mismatch";
  /** Card hash recomputed from the answer, its salt and the card's details. */
  leaf: string;
  /** Hashes after each step up the tree, bottom first; the last one is the recomputed root. */
  steps: string[];
  root: string;
  /** merkle_root of the CardSet account on Solana, or null when there is no such account. */
  onchainRoot: string | null;
  checks: Check[];
}

export type VerifyResult = VerifyMatch | { status: "unreachable" };

/** Leaf and root from the reveal alone (no network). */
export function recompute(reveal: Reveal) {
  const p = reveal.proof;
  const leaf = leafHash(
    reveal.setId,
    reveal.leafIndex,
    reveal.outcome === "RUG" ? 1 : 0,
    fromHex(p.metaHash),
    fromHex(p.salt),
  );
  const path = p.path.map(fromHex);
  // Same walk as rootFromProof, keeping every step to show it.
  const steps: string[] = [];
  let cur = leaf;
  for (const [k, sib] of path.entries()) {
    cur = ((reveal.leafIndex >>> k) & 1) === 0 ? nodeHash(cur, sib) : nodeHash(sib, cur);
    steps.push(toHex(cur));
  }
  return { leaf: toHex(leaf), steps, root: toHex(rootFromProof(leaf, reveal.leafIndex, path)) };
}

/**
 * Recomputes leaf and root, then reads the CardSet account and compares. Returns "unreachable"
 * only when Solana could not be read; anything that does not add up is "mismatch".
 */
export async function verifyReveal(
  reveal: Reveal,
  opts: { rpcUrl?: string; programId?: string; signal?: AbortSignal } = {},
): Promise<VerifyResult> {
  const p = reveal.proof;
  const programId = address(opts.programId ?? PROGRAM_ID);
  let local: ReturnType<typeof recompute>;
  try {
    local = recompute(reveal);
  } catch {
    // Malformed hex from the server: nothing can match.
    return { status: "mismatch", leaf: "", steps: [], root: "", onchainRoot: null, checks: [] };
  }

  let account: Awaited<ReturnType<typeof fetchEncodedAccount>>;
  try {
    const rpc = createSolanaRpc(opts.rpcUrl ?? RPC_URL);
    account = await fetchEncodedAccount(rpc, address(p.cardSetAddress), {
      abortSignal: opts.signal ?? AbortSignal.timeout(10_000),
      commitment: "confirmed",
    });
  } catch {
    return { status: "unreachable" };
  }

  const [pda] = await findCardSetPda(reveal.setId, programId);
  const checks: Check[] = [
    { label: "Card hash matches the one in the proof", ok: local.leaf === p.leafHash },
    { label: "Root matches the one in the proof", ok: local.root === p.root },
    { label: "Card set address belongs to the Beagly program", ok: pda === p.cardSetAddress },
  ];

  let onchainRoot: string | null = null;
  if (!account.exists) {
    checks.push({ label: "Card set account exists on Solana", ok: false });
  } else {
    checks.push({
      label: "Card set account is owned by the Beagly program",
      ok: account.programAddress === programId,
    });
    try {
      const set = decodeCardSet(account).data;
      onchainRoot = toHex(set.merkleRoot);
      checks.push({ label: "Card set number matches", ok: set.setId === reveal.setId });
      // The card details are hashed with the rule version locked in the account.
      const meta = cardMetaHash(
        addressBytes(reveal.identity.mint as Address),
        addressBytes(reveal.identity.pool as Address),
        fromHex(p.snapshotSha256),
        set.ruleVersion,
      );
      checks.push({
        label: "Card details (token, pool, data snapshot) match the card hash",
        ok: toHex(meta) === p.metaHash,
      });
      checks.push({ label: "Root matches the root on Solana", ok: onchainRoot === local.root });
    } catch {
      checks.push({ label: "Card set account can be read", ok: false });
    }
  }

  return {
    status: checks.every((c) => c.ok) ? "match" : "mismatch",
    ...local,
    onchainRoot,
    checks,
  };
}
