import { sha256 } from '@noble/hashes/sha2.js';
import { getAddressEncoder, type Address } from '@solana/kit';

const te = new TextEncoder();
const u8 = (n: number) => Uint8Array.of(n & 0xff);
const u16le = (n: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; };
const u32le = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
const u64le = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, n, true); return b; };
const cat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const H = (...parts: Uint8Array[]) => sha256(cat(...parts));
export const addrBytes = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));

export const cardMetaHash = (mint: Uint8Array, pool: Uint8Array, snapshotSha256: Uint8Array, ruleVersion: number) =>
  H(te.encode('beagly:meta:v1'), mint, pool, snapshotSha256, u16le(ruleVersion));
export const leafHash = (setId: number, leafIndex: number, outcome: 0 | 1, meta: Uint8Array, salt: Uint8Array) =>
  H(u8(0), te.encode('beagly:leaf:v1'), u32le(setId), u32le(leafIndex), u8(outcome), meta, salt);
export const nodeHash = (l: Uint8Array, r: Uint8Array) => H(u8(1), l, r);
export const rootFromProof = (leaf: Uint8Array, idx: number, proof: Uint8Array[]) =>
  proof.reduce((cur, sib, k) => (((idx >>> k) & 1) === 0 ? nodeHash(cur, sib) : nodeHash(sib, cur)), leaf);
export const picksHash = (roundId: bigint, player: Uint8Array, mask: number, salt: Uint8Array) =>
  H(te.encode('beagly:picks:v1'), u64le(roundId), player, u16le(mask), salt);
export const drawSeed = (roundId: bigint, seedSlot: bigint, slotHash: Uint8Array, root: Uint8Array) =>
  H(te.encode('beagly:draw:v1'), u64le(roundId), u64le(seedSlot), slotHash, root);
export const drawRand = (seed: Uint8Array, i: number) => new DataView(H(seed, u8(i)).buffer).getBigUint64(0, true);

const fill = (v: number) => new Uint8Array(32).fill(v);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const meta = cardMetaHash(fill(1), fill(2), fill(3), 1);
const leaf = leafHash(7, 5, 1, meta, fill(4));
console.log('meta ', hex(meta));
console.log('leaf ', hex(leaf));
console.log('picks', hex(picksHash(42n, fill(9), 0b10110, fill(4))));
const seed = drawSeed(42n, 1000n, fill(5), fill(6));
console.log('seed ', hex(seed));
console.log('rand0', drawRand(seed, 0).toString());
console.log('root ', hex(rootFromProof(leaf, 5, [fill(7), fill(8)])));
