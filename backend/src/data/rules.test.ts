import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../test/fixtures.ts";
import { applyRule, type Candle, labelFrom, mergeSeries, R6_V1, R7_V1 } from "./rules.ts";

const H = 3600;
const D = 24 * H;

interface LabelRow {
  pool: string;
  d7: { ratio_to_card: number; daily_vol_last7: number[] };
  d30: { ratio_to_card: number; daily_vol_last7: number[] };
  expected: { R7_d30: "RUG" | "RUN"; R6_d7: "RUG" | "RUN" };
}

test("R7 v1 (30d) reproduces the labels of all 323 sample pools", () => {
  const { rows } = fixture<{ rows: LabelRow[] }>("sample-pools-labels.json");
  assert.equal(rows.length, 323);
  let rug = 0;
  for (const r of rows) {
    const got = labelFrom(R7_V1, r.d30.ratio_to_card, r.d30.daily_vol_last7).label;
    assert.equal(got, r.expected.R7_d30, r.pool);
    if (got === "RUG") rug++;
  }
  assert.equal(rug, 249); // dataset-feasibility.md §4, column A 30d
});

test("R6 v1 (7d, last 3 days) reproduces the labels of all 323 sample pools", () => {
  const { rows } = fixture<{ rows: LabelRow[] }>("sample-pools-labels.json");
  let rug = 0;
  for (const r of rows) {
    const got = labelFrom(R6_V1, r.d7.ratio_to_card, r.d7.daily_vol_last7).label;
    assert.equal(got, r.expected.R6_d7, r.pool);
    if (got === "RUG") rug++;
  }
  assert.equal(rug, 191); // §4, column A 7d
});

test("applyRule on a recorded OHLCV series (CRAIC) gives the hand-checked values", () => {
  const list = fixture("ohlcv_hour_craic_T30d.json").data.attributes.ohlcv_list as Candle[];
  const series = list.slice().sort((a, b) => a[0] - b[0]);
  const t0 = Date.parse("2026-10-14T04:36:59Z") / 1000;
  const now = t0 + 60 * D;
  const r7 = applyRule(R7_V1, series, t0, now);
  assert.ok(r7);
  assert.equal(r7.p0, 0.000010218323461370369);
  assert.equal(r7.pEnd, 0.000004454411113309592);
  assert.ok(Math.abs(r7.ratio - 0.4359238705007892) < 1e-12);
  assert.deepEqual(
    r7.dailyVolumes.map((v) => Math.round(v * 100) / 100),
    [1127.12, 8.75, 0, 0, 0, 0, 431.03],
  );
  assert.equal(r7.label, "RUN");
  assert.equal(r7.priceHit, false);
  assert.equal(r7.volumeHit, false);
  const r6 = applyRule(R6_V1, series, t0, now);
  assert.equal(r6?.label, "RUN");
  assert.equal(r6?.dailyVolumes.length, 3);
});

const flat = (
  t0: number,
  hours: number[],
  price: (h: number) => number,
  vol: (h: number) => number,
) => hours.map((h) => [t0 + h * H, price(h), price(h), price(h), price(h), vol(h)] as Candle);

test("price rule: p30 below 10% of p0 is a RUG", () => {
  const t0 = 1_790_000_000;
  const hours = Array.from({ length: 720 }, (_, h) => h);
  const s = flat(
    t0,
    hours,
    (h) => (h < 24 ? 1 : 0.05),
    () => 1000,
  );
  const o = applyRule(R7_V1, s, t0, t0 + 31 * D);
  assert.equal(o?.label, "RUG");
  assert.equal(o?.priceHit, true);
  assert.equal(o?.volumeHit, false);
});

test("exactly 10% is not a price hit; volume death on all 7 days is a RUG", () => {
  const t0 = 1_790_000_000;
  const hours = Array.from({ length: 720 }, (_, h) => h);
  const alive = flat(
    t0,
    hours,
    (h) => (h < 24 ? 1 : 0.1),
    () => 50,
  );
  assert.equal(applyRule(R7_V1, alive, t0, t0 + 31 * D)?.label, "RUN");
  // Trading stops after day 22: every one of the last 7 days has < $100.
  const dead = flat(
    t0,
    hours.filter((h) => h < 22 * 24),
    () => 1,
    () => 50,
  );
  const o = applyRule(R7_V1, dead, t0, t0 + 31 * D);
  assert.equal(o?.label, "RUG");
  assert.equal(o?.priceHit, false, "price is frozen, not crashed");
  assert.equal(o?.volumeHit, true);
  // One day with $100 among the last 7 keeps it a RUN.
  const blip = [...dead, [t0 + 25 * D, 1, 1, 1, 1, 100] as Candle].sort((a, b) => a[0] - b[0]);
  assert.equal(applyRule(R7_V1, blip, t0, t0 + 31 * D)?.label, "RUN");
});

test("candles starting at or after T0+24h do not set the card price", () => {
  const t0 = 1_790_000_000;
  const s: Candle[] = [
    [t0 + 23 * H, 1, 1, 1, 2, 10],
    [t0 + 24 * H, 1, 1, 1, 999, 10],
    [t0 + 29 * D, 1, 1, 1, 1, 10],
  ];
  assert.equal(applyRule(R7_V1, s, t0, t0 + 31 * D)?.p0, 2);
});

test("no outcome before the horizon has passed or without a card price", () => {
  const t0 = 1_790_000_000;
  const s: Candle[] = [[t0, 1, 1, 1, 1, 1]];
  assert.equal(applyRule(R7_V1, s, t0, t0 + 29 * D), null);
  assert.equal(applyRule(R7_V1, [[t0 + 2 * D, 1, 1, 1, 1, 1]], t0, t0 + 31 * D), null);
});

test("mergeSeries sums volume and takes the price of the busier pool per hour", () => {
  const a: Candle[] = [
    [0, 1, 2, 0.5, 1.5, 10],
    [3600, 1, 1, 1, 1, 5],
  ];
  const b: Candle[] = [
    [3600, 2, 3, 0.9, 2.5, 50],
    [7200, 3, 3, 3, 3, 7],
  ];
  assert.deepEqual(mergeSeries(a, b), [
    [0, 1, 2, 0.5, 1.5, 10],
    [3600, 2, 3, 0.9, 2.5, 55],
    [7200, 3, 3, 3, 3, 7],
  ]);
});

test("card sets default to the 7-day rule and a 50:50 deck", async () => {
  const { DEFAULT_RULE, DEFAULT_RUG_SHARE } = await import("./rules.ts");
  assert.equal(DEFAULT_RULE.version, "R6v1");
  assert.equal(DEFAULT_RULE.horizonDays, 7);
  assert.equal(DEFAULT_RUG_SHARE, 0.5);
});
