import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { cardMetaHash, leafHash, rootFromProof } from "@beagly/shared";
import { buildTree, depthFor, verifyTree } from "./merkle.ts";

const fill = (v: number) => new Uint8Array(32).fill(v);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
// Independent node hash: sha256(0x01 || left || right).
const node = (l: Buffer, r: Buffer) =>
  createHash("sha256")
    .update(Buffer.concat([Buffer.of(1), l, r]))
    .digest();

test("depth is the smallest d with 2^d >= n", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 8, 9, 4096].map(depthFor), [0, 1, 2, 2, 3, 3, 4, 12]);
  assert.throws(() => depthFor(0));
});

test("root matches an independent computation with zero padding", () => {
  const leaves = [1, 2, 3, 4, 5].map(fill);
  const t = buildTree(leaves);
  assert.equal(t.depth, 3);
  const L = [...leaves.map((x) => Buffer.from(x)), ...[0, 0, 0].map(() => Buffer.alloc(32))];
  const l1 = [0, 2, 4, 6].map((i) => node(L[i] as Buffer, L[i + 1] as Buffer));
  const l2 = [node(l1[0] as Buffer, l1[1] as Buffer), node(l1[2] as Buffer, l1[3] as Buffer)];
  assert.equal(hex(t.root), node(l2[0] as Buffer, l2[1] as Buffer).toString("hex"));
  assert.ok(verifyTree(leaves, t));
});

test("every proof verifies with @beagly/shared rootFromProof, and a wrong index fails", () => {
  const leaves = Array.from({ length: 13 }, (_, i) => fill(i + 10));
  const t = buildTree(leaves);
  for (let i = 0; i < leaves.length; i++)
    assert.equal(hex(rootFromProof(leaves[i] as Uint8Array, i, t.proofs[i] ?? [])), hex(t.root));
  assert.notEqual(hex(rootFromProof(leaves[3] as Uint8Array, 4, t.proofs[3] ?? [])), hex(t.root));
});

test("a tree holding the golden leaf proves it at its index", () => {
  // Golden vector inputs from packages/shared/src/hash.test.ts.
  const meta = cardMetaHash(fill(1), fill(2), fill(3), 1);
  const leaf = leafHash(7, 5, 1, meta, fill(4));
  assert.equal(hex(leaf), "a158549a8fe32d78cb972daee5bf26b44b2f77fdf6c65aa0ae416b5e09fe4bf8");
  const leaves = Array.from({ length: 8 }, (_, i) => (i === 5 ? leaf : fill(50 + i)));
  const t = buildTree(leaves);
  assert.equal(hex(rootFromProof(leaf, 5, t.proofs[5] ?? [])), hex(t.root));
});

test("single leaf: depth 0, root is the leaf", () => {
  const t = buildTree([fill(9)]);
  assert.equal(t.depth, 0);
  assert.equal(hex(t.root), hex(fill(9)));
  assert.deepEqual(t.proofs, [[]]);
});
