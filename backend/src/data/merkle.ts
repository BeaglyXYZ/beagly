// Merkle tree over card leaves, same rules as the program (docs/research/solana-design.md §3.2):
// pad to 2^depth with [0u8; 32], parents are nodeHash(left, right) from @beagly/shared, and a
// proof lists siblings from the bottom up. rootFromProof (shared) verifies it.
import { nodeHash, rootFromProof } from "@beagly/shared";

export const MAX_LEAVES = 4096; // CandidateSet bitmap; depth ≤ 12

export interface Tree {
  root: Uint8Array;
  depth: number;
  proofs: Uint8Array[][];
}

export function depthFor(n: number): number {
  if (n < 1) throw new Error("a tree needs at least one leaf");
  let d = 0;
  while (2 ** d < n) d++;
  return d;
}

export function buildTree(leaves: Uint8Array[]): Tree {
  if (leaves.length > MAX_LEAVES) throw new Error(`at most ${MAX_LEAVES} leaves`);
  const depth = depthFor(leaves.length);
  const zero = new Uint8Array(32);
  let level = Array.from({ length: 2 ** depth }, (_, i) => leaves[i] ?? zero);
  const levels = [level];
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2)
      next.push(nodeHash(level[i] as Uint8Array, level[i + 1] as Uint8Array));
    level = next;
    levels.push(level);
  }
  const proofs = leaves.map((_, idx) => {
    const proof: Uint8Array[] = [];
    let i = idx;
    for (let k = 0; k < depth; k++) {
      proof.push((levels[k] as Uint8Array[])[i ^ 1] as Uint8Array);
      i >>= 1;
    }
    return proof;
  });
  return { root: level[0] as Uint8Array, depth, proofs };
}

export function verifyTree(leaves: Uint8Array[], tree: Tree): boolean {
  const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
  const root = hex(tree.root);
  return leaves.every((leaf, i) => hex(rootFromProof(leaf, i, tree.proofs[i] ?? [])) === root);
}
