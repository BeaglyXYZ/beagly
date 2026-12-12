import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candle } from "../data/rules.ts";
import { assertNoIdentity, cardAlias, revealCharts } from "./reveal.ts";

const t0 = 1_760_000_400 + 1800;
const series: Candle[] = Array.from({ length: 31 * 24 }, (_, h) => [
  1_760_000_400 + h * 3600,
  2,
  4,
  1,
  2,
  10.123,
]);

test("revealCharts splits at T0+7d and stops at T0+30d, prices indexed to p0 = 100", () => {
  const { chartToAnswer, chartAfter } = revealCharts(series, t0, 2, 7);
  assert.equal(chartToAnswer[0]?.h, 0);
  assert.deepEqual(chartToAnswer[0], { h: 0, o: 100, hi: 200, lo: 50, c: 100, v: 10.12 });
  assert.equal(chartToAnswer.at(-1)?.h, 7 * 24);
  assert.equal(chartAfter[0]?.h, 7 * 24 + 1);
  assert.equal(chartAfter.at(-1)?.h, 30 * 24);
  assert.equal(chartToAnswer.length + chartAfter.length, 30 * 24 + 1);
});

test("revealCharts drops candles outside the window", () => {
  const early: Candle = [1_760_000_400 - 3600, 1, 1, 1, 1, 1];
  const { chartToAnswer } = revealCharts([early, ...series], t0, 2, 7);
  assert.equal(chartToAnswer[0]?.h, 0);
});

test("cardAlias is stable per set and leaf and differs across leaves", () => {
  assert.equal(cardAlias(1, 7), cardAlias(1, 7));
  assert.match(cardAlias(1, 7), /^Token #\d{4}$/);
  const all = new Set(Array.from({ length: 50 }, (_, i) => cardAlias(1, i)));
  assert.ok(all.size > 40);
});

test("assertNoIdentity throws when a secret value is in the card", () => {
  assert.throws(() => assertNoIdentity('{"x":"PoolAddr123"}', ["PoolAddr123"]), /leak/);
  assert.doesNotThrow(() => assertNoIdentity('{"x":1}', ["PoolAddr123", null, "ab"]));
});
