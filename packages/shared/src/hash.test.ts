import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cardMetaHash,
  depthFor,
  drawRand,
  drawSeed,
  leafHash,
  merkleTree,
  picksHash,
  rootFromProof,
} from "./hash.ts";

// Golden vectors, identical to the Rust side (docs/research/solana-design.md §3.2).
const fill = (v: number) => new Uint8Array(32).fill(v);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

test("hash scheme v1 matches the program's golden vectors", () => {
  const meta = cardMetaHash(fill(1), fill(2), fill(3), 1);
  const leaf = leafHash(7, 5, 1, meta, fill(4));
  const seed = drawSeed(42n, 1000n, fill(5), fill(6));
  assert.equal(hex(meta), "6e4b03bc0a4abd7e9e751fa33ddb292d87db7f826729fca7ec470887fa95ccff");
  assert.equal(hex(leaf), "a158549a8fe32d78cb972daee5bf26b44b2f77fdf6c65aa0ae416b5e09fe4bf8");
  assert.equal(
    hex(picksHash(42n, fill(9), 0b10110, fill(4))),
    "ce19e24b2f40fda3c420834cf8190076c9558790db3a8095240352e91998d547",
  );
  assert.equal(hex(seed), "96bd8f7538515458136a3ab760c760bf32b848b0cab910cb55821fc5b1d14c06");
  assert.equal(drawRand(seed, 0), 4660921518984852641n);
  assert.equal(
    hex(rootFromProof(leaf, 5, [fill(7), fill(8)])),
    "ced6e23455b3aeba43252072fa65c4a7542fc03257f8e0d38dbfcfbe2f2893fc",
  );
});

// Same vector as `merkle_tree_golden_vector` in contract/programs/beagly/tests/card_set.rs.
test("merkleTree pads with zero leaves and matches the program's tree vector", () => {
  const leaves = [0, 1, 2].map((i) => leafHash(7, i, (i % 2) as 0 | 1, fill(1), fill(4)));
  const tree = merkleTree(leaves, 2);
  assert.equal(hex(tree.root), "ed0a5798260298b8788226c9bf565c9f831be57b83dc611389277689b25666e6");
  leaves.forEach((leaf, i) => {
    assert.equal(hex(rootFromProof(leaf, i, tree.proof(i))), hex(tree.root));
  });
  assert.equal(depthFor(1), 0);
  assert.equal(depthFor(3), 2);
  assert.equal(depthFor(16384), 14);
  assert.equal(depthFor(16385), 15);
});
