// Hash scheme v1 (draft). Every function here must produce the same bytes as
// contract/programs/beagly/src/hashing.rs. The golden vectors in hash.test.ts are shared with
// the Rust tests; change both sides together or neither. Spec: docs/research/solana-design.md §3.2.
import { sha256 } from "@noble/hashes/sha2.js";
import { type Address, getAddressEncoder } from "@solana/kit";

const te = new TextEncoder();
const u8 = (n: number) => Uint8Array.of(n & 0xff);
const u16le = (n: number) => {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
};
const u32le = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
const u64le = (n: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
};
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const H = (...parts: Uint8Array[]) => sha256(concat(...parts));

export type Outcome = 0 | 1; // 0 = RUN, 1 = RUG

export const addressBytes = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

export const cardMetaHash = (
  mint: Uint8Array,
  pool: Uint8Array,
  snapshotSha256: Uint8Array,
  ruleVersion: number,
) => H(te.encode("beagly:meta:v1"), mint, pool, snapshotSha256, u16le(ruleVersion));

export const leafHash = (
  setId: number,
  leafIndex: number,
  outcome: Outcome,
  meta: Uint8Array,
  salt: Uint8Array,
) => H(u8(0), te.encode("beagly:leaf:v1"), u32le(setId), u32le(leafIndex), u8(outcome), meta, salt);

export const nodeHash = (left: Uint8Array, right: Uint8Array) => H(u8(1), left, right);

export const rootFromProof = (leaf: Uint8Array, index: number, proof: Uint8Array[]) =>
  proof.reduce(
    (cur, sib, k) => (((index >>> k) & 1) === 0 ? nodeHash(cur, sib) : nodeHash(sib, cur)),
    leaf,
  );

export const picksHash = (roundId: bigint, player: Uint8Array, mask: number, salt: Uint8Array) =>
  H(te.encode("beagly:picks:v1"), u64le(roundId), player, u16le(mask), salt);

export const drawSeed = (
  roundId: bigint,
  seedSlot: bigint,
  slotHash: Uint8Array,
  root: Uint8Array,
) => H(te.encode("beagly:draw:v1"), u64le(roundId), u64le(seedSlot), slotHash, root);

export const drawRand = (seed: Uint8Array, i: number) =>
  new DataView(H(seed, u8(i)).buffer).getBigUint64(0, true);

/** Padding leaf for tree slots at index >= leaf count. */
export const EMPTY_LEAF = new Uint8Array(32);

export interface MerkleTree {
  depth: number;
  root: Uint8Array;
  /** Index-ordered proof for leaf `index` (bottom level first), as `rootFromProof` expects. */
  proof: (index: number) => Uint8Array[];
}

/**
 * Builds the card tree the program verifies against: leaves padded to 2^depth with
 * `EMPTY_LEAF`, parents `nodeHash(left, right)`. Same rules as the Rust test builder.
 */
export const merkleTree = (leaves: Uint8Array[], depth: number): MerkleTree => {
  const size = 2 ** depth;
  if (leaves.length > size) throw new Error(`${leaves.length} leaves do not fit depth ${depth}`);
  const levels: Uint8Array[][] = [Array.from({ length: size }, (_, i) => leaves[i] ?? EMPTY_LEAF)];
  for (let k = 0; k < depth; k++) {
    const prev = levels[k] as Uint8Array[];
    const next: Uint8Array[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      next.push(nodeHash(prev[i] as Uint8Array, prev[i + 1] as Uint8Array));
    }
    levels.push(next);
  }
  return {
    depth,
    root: (levels[depth] as Uint8Array[])[0] as Uint8Array,
    proof: (index) =>
      Array.from(
        { length: depth },
        (_, k) => (levels[k] as Uint8Array[])[(index >>> k) ^ 1] as Uint8Array,
      ),
  };
};

/** Smallest depth whose tree holds `count` leaves. */
export const depthFor = (count: number) => Math.max(0, Math.ceil(Math.log2(Math.max(1, count))));
