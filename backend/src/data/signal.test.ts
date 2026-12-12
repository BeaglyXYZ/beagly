import assert from "node:assert/strict";
import { test } from "node:test";
import {
  auc,
  bucketRates,
  crossValidate,
  fitTree,
  predictTree,
  type Row,
  signalReport,
  stratifiedFolds,
} from "./signal.ts";

test("AUC: perfect, inverted, random ties", () => {
  assert.equal(auc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1]), 1);
  assert.equal(auc([0.9, 0.8, 0.2, 0.1], [0, 0, 1, 1]), 0);
  assert.equal(auc([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1]), 0.5);
  // One inversion out of four pairs.
  assert.equal(auc([0.1, 0.6, 0.5, 0.9], [0, 0, 1, 1]), 0.75);
});

// Synthetic rows: `signal` separates the classes, `noise` does not.
function synth(n: number): Row[] {
  let s = 7;
  const r = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  return Array.from({ length: n }, (_, i) => {
    const y: 0 | 1 = r() < 0.6 ? 1 : 0;
    return {
      pool: `p${i}`,
      venue: i % 2 ? "pumpswap" : "raydium",
      week: `2026-${String(9 + (i % 3)).padStart(2, "0")}-01`,
      y,
      x: { signal: y + (r() - 0.5) * 1.2, noise: r(), gap: i % 10 === 0 ? null : r() },
    };
  });
}

test("stratified folds keep the class ratio in each fold", () => {
  const rows = synth(500);
  const folds = stratifiedFolds(rows, 5, "s");
  for (let f = 0; f < 5; f++) {
    const fr = rows.filter((_, i) => folds[i] === f);
    const share = fr.filter((x) => x.y).length / fr.length;
    const all = rows.filter((x) => x.y).length / rows.length;
    assert.ok(Math.abs(share - all) < 0.02);
  }
});

test("CV finds a real signal and not a fake one", () => {
  const rows = synth(600);
  const good = crossValidate(rows, ["signal"], [], "logistic", 5, 2);
  const bad = crossValidate(rows, ["noise"], [], "logistic", 5, 2);
  assert.ok(good.auc > 0.85, `signal AUC ${good.auc}`);
  assert.ok(Math.abs(bad.auc - 0.5) < 0.08, `noise AUC ${bad.auc}`);
  assert.ok(good.accuracy > good.majorityAccuracy);
  const tree = crossValidate(rows, ["signal", "noise"], [], "tree", 5, 1);
  assert.ok(tree.auc > 0.8);
});

test("tree splits on the informative feature", () => {
  const X = Array.from({ length: 200 }, (_, i) => [i < 100 ? 0 : 1, (i * 37) % 11]);
  const y = X.map((x) => (x[0] === 1 ? 1 : 0) as 0 | 1);
  const t = fitTree(X, y, 2);
  assert.ok("f" in t && t.f === 0);
  assert.equal(predictTree(t, [1, 3]), 1);
  assert.equal(predictTree(t, [0, 3]), 0);
});

test("bucket rates count missing values separately", () => {
  const b = bucketRates(synth(100), "gap");
  assert.equal(b.missing, 10);
  assert.equal(
    b.buckets.reduce((s, x) => s + x.n, 0),
    90,
  );
});

test("report renders base rate and model tables", () => {
  const rows = synth(300).map((r) => ({
    ...r,
    x: { log_volume_usd: r.x.signal ?? null, active_hours: 12, sell_share: r.x.noise ?? null },
  }));
  const { md } = signalReport(rows, "R7v1");
  assert.match(md, /## R7v1: n = 300, RUG \d+/);
  assert.match(md, /logistic L2 \| all features \+ venue/);
  assert.match(md, /Time split/);
});
