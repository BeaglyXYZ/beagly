import assert from "node:assert/strict";
import { test } from "node:test";
import type { CardFeatures } from "../data/features.ts";
import type { Label } from "../data/rules.ts";
import {
  type CardInPlay,
  explainReveal,
  type HistoryCard,
  hints,
  type Options,
  revealedPool,
} from "./detective.ts";
import {
  bucketIndex,
  DETECTIVE_VERSION,
  detectiveVector,
  FEATURE_DEFS,
  type FeatureKey,
  type Vector,
} from "./features.ts";
import { formatHints, formatReveal } from "./report.ts";

// ---- fixtures
const NOW = 1_800_000_000;
const OPTS: Options = { ruleVersion: "R6v1", asOf: NOW };

/** A "middle of the road" card: every feature in a bucket where the fixtures have no lean. */
const NEUTRAL: Vector = {
  last6h_volume_share: 0.05,
  active_hours: 22,
  price_change_pct: 20,
  first6h_volume_share: 0.7,
  drawdown_from_high_pct: -60,
  sell_share: 0.45,
};

let seq = 0;
function card(
  x: Partial<Vector>,
  label: Label | null,
  extra: Partial<HistoryCard> = {},
): HistoryCard {
  seq++;
  return {
    id: `c${seq}`,
    setId: seq % 2 ? 1 : 2,
    x: { ...NEUTRAL, ...x },
    ruleVersion: "R6v1",
    label,
    revealedAt: NOW - 100,
    ...extra,
  };
}

function many(nRug: number, nRun: number, x: Partial<Vector>, extra: Partial<HistoryCard> = {}) {
  return [
    ...Array.from({ length: nRug }, () => card(x, "RUG", extra)),
    ...Array.from({ length: nRun }, () => card(x, "RUN", extra)),
  ];
}

/**
 * History: 100 neutral cards (45 RUG / 55 RUN), 50 cards with a dead last 6 hours (40 RUG / 10 RUN,
 * price unknown) and 50 with a price up > 100% (10 RUG / 40 RUN, last-6h share unknown).
 * Base rate 95 / 200 = 47.5%; every neutral bucket sits at 45–47.5%, under the 5-point lean.
 */
function history(): HistoryCard[] {
  return [
    ...many(45, 55, {}),
    ...many(40, 10, { last6h_volume_share: 0.0002, price_change_pct: null }),
    ...many(10, 40, { price_change_pct: 250, last6h_volume_share: null }),
  ];
}

const inPlay = (x: Partial<Vector>, id = "in-play"): CardInPlay => ({
  id,
  x: { ...NEUTRAL, ...x },
});

// ---- buckets
test("every feature's buckets cover the number line once, with no gaps or overlaps", () => {
  for (const def of FEATURE_DEFS) {
    const b = def.buckets;
    assert.equal(b[0]?.lo, Number.NEGATIVE_INFINITY, def.key);
    assert.equal(b[b.length - 1]?.hi, Number.POSITIVE_INFINITY, def.key);
    for (let i = 1; i < b.length; i++) assert.equal(b[i]?.lo, b[i - 1]?.hi, `${def.key} ${i}`);
    for (const v of [-1e9, -100, -93, -0.5, 0, 0.001, 0.5, 0.99, 1, 24, 25, 1e9])
      assert.ok(bucketIndex(def, v) >= 0, `${def.key} ${v}`);
  }
});

test("bucket edges: lo is inclusive, hi is exclusive", () => {
  const last6 = FEATURE_DEFS.find((f) => f.key === "last6h_volume_share");
  assert.ok(last6);
  assert.equal(bucketIndex(last6, 0), 0);
  assert.equal(bucketIndex(last6, 0.000999), 0);
  assert.equal(bucketIndex(last6, 0.001), 1);
  assert.equal(bucketIndex(last6, 1), 3);
  const hours = FEATURE_DEFS.find((f) => f.key === "active_hours");
  assert.ok(hours);
  assert.equal(bucketIndex(hours, 20), 0);
  assert.equal(bucketIndex(hours, 21), 1);
  assert.equal(bucketIndex(hours, 24), 2);
  assert.equal(bucketIndex(hours, 25), 2);
});

test("features are the six strongest from the signal check, ordered by |AUC − 0.5|", () => {
  const keys: FeatureKey[] = FEATURE_DEFS.map((f) => f.key);
  assert.deepEqual(keys, [
    "last6h_volume_share",
    "active_hours",
    "price_change_pct",
    "first6h_volume_share",
    "drawdown_from_high_pct",
    "sell_share",
  ]);
  const strength = FEATURE_DEFS.map((f) => Math.abs(f.aucR6 - 0.5));
  for (let i = 1; i < strength.length; i++)
    assert.ok((strength[i] as number) <= (strength[i - 1] as number));
});

// ---- happy path
test("a card with a dead last 6 hours gets a RUG-leaning hint with exact counts, in EN and ID", () => {
  const h = history();
  const r = hints(inPlay({ last6h_volume_share: 0 }), h, OPTS);
  assert.equal(r.detectiveVersion, DETECTIVE_VERSION);
  assert.equal(r.base.n, 200);
  assert.equal(r.base.rug, 95);
  assert.equal(r.hints.length, 1);
  const hint = r.hints[0];
  assert.ok(hint);
  assert.equal(hint.feature, "last6h_volume_share");
  assert.equal(hint.pointsTo, "RUG");
  assert.deepEqual([hint.bucket.n, hint.bucket.rug, hint.bucket.run], [50, 40, 10]);
  assert.equal(hint.lift, 40 / 50 - 95 / 200);
  assert.equal(
    hint.text.en,
    "Of 50 earlier cards where the last 6 hours of the first day had under 0.1% of the day's volume, 80% were RUG by day 7 and 20% were still trading after 7 days.",
  );
  assert.equal(
    hint.text.id,
    "Dari 50 kartu sebelumnya yang volume 6 jam terakhir hari pertamanya di bawah 0,1% volume hari itu, 80% RUG dalam 7 hari dan 20% masih diperdagangkan setelah 7 hari.",
  );
  assert.equal(hint.valueText.en, "0.00% of the day's volume in the last 6 hours");
  assert.equal(hint.valueText.id, "0,00% volume hari itu ada di 6 jam terakhir");
});

test("a card that doubled gets a RUN-leaning hint described as still trading, never safe", () => {
  const r = hints(inPlay({ price_change_pct: 180 }), history(), OPTS);
  const hint = r.hints.find((x) => x.feature === "price_change_pct");
  assert.ok(hint);
  assert.equal(hint.pointsTo, "RUN");
  assert.match(
    hint.text.en,
    /Of 50 earlier cards where the price more than doubled.*20% were RUG by day 7 and 80% were still trading after 7 days\./,
  );
  assert.match(hint.text.id, /80% masih diperdagangkan setelah 7 hari\./);
  assert.equal(hint.valueText.en, "price +180% over the first day");
});

test("hints are sorted by lean and capped at maxHints", () => {
  const h = [
    ...many(40, 60, {}),
    ...many(45, 5, { last6h_volume_share: 0, price_change_pct: -99, active_hours: 14 }),
  ];
  const r = hints(
    inPlay({ last6h_volume_share: 0, price_change_pct: -99, active_hours: 14 }),
    h,
    OPTS,
  );
  assert.equal(r.hints.length, 3);
  // All three have the same lean: ties are broken by the signal-check AUC order.
  assert.deepEqual(
    r.hints.map((x) => x.feature),
    ["last6h_volume_share", "active_hours", "price_change_pct"],
  );
  assert.equal(
    hints(inPlay({ last6h_volume_share: 0 }), h, { ...OPTS, maxHints: 1 }).hints.length,
    1,
  );
});

test("Indonesian numbers use Indonesian separators", () => {
  const h = [...many(400, 600, {}), ...many(1000, 245, { active_hours: 12 })];
  const r = hints(inPlay({ active_hours: 13 }), h, OPTS);
  const hint = r.hints[0];
  assert.ok(hint);
  assert.match(hint.text.en, /^Of 1,245 earlier cards/);
  assert.match(hint.text.id, /^Dari 1\.245 kartu sebelumnya/);
});

// ---- sources
test("every hint carries its source: rule, feature definition, bucket, and the exact cards", () => {
  const h = history();
  const r = hints(inPlay({ last6h_volume_share: 0 }), h, OPTS);
  const s = r.hints[0]?.source;
  assert.ok(s);
  assert.equal(s.ruleVersion, "R6v1");
  assert.equal(s.horizonDays, 7);
  assert.equal(s.detectiveVersion, DETECTIVE_VERSION);
  assert.match(s.rule.en, /below 10% of the card price.*under \$100 on each of the last 3 days/);
  assert.match(s.rule.id, /masih diperdagangkan setelah 7 hari/);
  assert.equal(s.feature.key, "last6h_volume_share");
  assert.match(s.feature.data, /hourly OHLCV/);
  assert.equal(s.feature.window, "[T0, T0+24h)");
  assert.deepEqual(s.bucket, { index: 0, lo: null, hi: 0.001 });
  const expected = h
    .filter((c) => c.x.last6h_volume_share !== null && c.x.last6h_volume_share < 0.001)
    .map((c) => c.id);
  assert.deepEqual(s.cards.ids, expected);
  assert.equal(s.cards.n, 50);
  assert.equal((s.cards.bySet["1"] ?? 0) + (s.cards.bySet["2"] ?? 0), 50);
  assert.equal(s.revealedAsOf, NOW);
});

// ---- leaks
test("LEAK: the card in play never counts, whatever label it carries in the history", () => {
  const h = history();
  const card = inPlay({ last6h_volume_share: 0 });
  const clean = hints(card, h, OPTS);
  for (const label of ["RUG", "RUN"] as const) {
    // The card in play slipped into the history with its (would-be) answer.
    const self: HistoryCard = { ...card, setId: 9, ruleVersion: "R6v1", label, revealedAt: 0 };
    assert.deepEqual(hints(card, [...h, self], OPTS), clean, `self as ${label}`);
    assert.deepEqual(hints(card, [self, ...h], OPTS), clean, `self first as ${label}`);
  }
  // Control: the same values under another id DO count, so the check above is not vacuous.
  const twin: HistoryCard = {
    ...card,
    id: "twin",
    setId: 9,
    ruleVersion: "R6v1",
    label: "RUN",
    revealedAt: 0,
  };
  assert.notDeepEqual(hints(card, [...h, twin], OPTS), clean);
});

test("LEAK: unrevealed cards never count, whatever label they carry", () => {
  const h = history();
  const card = inPlay({ last6h_volume_share: 0, price_change_pct: 300 });
  const clean = hints(card, h, OPTS);
  const clean2 = explainReveal(card, "RUG", h, OPTS);
  const flood = (label: Label | null, extra: Partial<HistoryCard>) =>
    Array.from({ length: 200 }, () => ({ ...cardOf(card.x, label), ...extra }));
  const variants: [string, HistoryCard[]][] = [
    ["not revealed (null)", flood("RUN", { revealedAt: null })],
    ["revealed after asOf", flood("RUN", { revealedAt: NOW + 1 })],
    ["no label", flood(null, { revealedAt: 0 })],
    ["other rule version", flood("RUN", { ruleVersion: "R7v1", revealedAt: 0 })],
  ];
  for (const [name, extra] of variants) {
    assert.deepEqual(hints(card, [...h, ...extra], OPTS), clean, name);
    assert.deepEqual(explainReveal(card, "RUG", [...h, ...extra], OPTS), clean2, name);
  }
  // Control: revealed exactly at asOf counts.
  assert.notDeepEqual(hints(card, [...h, ...flood("RUN", { revealedAt: NOW })], OPTS), clean);
});

function cardOf(x: Vector, label: Label | null): HistoryCard {
  seq++;
  return { id: `u${seq}`, setId: 3, x, ruleVersion: "R6v1", label, revealedAt: 0 };
}

test("LEAK: the reveal explanation never counts the revealed card itself", () => {
  const h = history();
  const card = inPlay({ last6h_volume_share: 0 });
  const self: HistoryCard = { ...card, setId: 1, ruleVersion: "R6v1", label: "RUG", revealedAt: 0 };
  const a = explainReveal(card, "RUG", h, OPTS);
  const b = explainReveal(card, "RUG", [...h, self], OPTS);
  assert.deepEqual(b, a);
  for (const c of [...a.clues, ...a.against]) assert.ok(!c.source.cards.ids.includes(card.id));
});

test("revealedPool applies the rules: id, rule version, label, revealedAt ≤ asOf", () => {
  const h = [
    card({}, "RUG", { id: "in-play" }),
    card({}, "RUG", { revealedAt: NOW }),
    card({}, "RUG", { revealedAt: NOW + 1 }),
    card({}, null),
    card({}, "RUN", { ruleVersion: "R7v1" }),
    card({}, "RUN", { revealedAt: null }),
  ];
  const pool = revealedPool({ id: "in-play" }, h, OPTS);
  assert.deepEqual(
    pool.map((c) => c.id),
    [h[1]?.id],
  );
});

test("LEAK: every card of the card in play's token is left out, other tokens stay", () => {
  const h = [
    card({}, "RUG", { id: "s1:5", token: "MintA" }),
    card({}, "RUN", { id: "s2:9", token: "MintA" }),
    card({}, "RUN", { id: "s1:6", token: "MintB" }),
    card({}, "RUG", { id: "s1:7" }),
  ];
  assert.deepEqual(
    revealedPool({ id: "s1:5", token: "MintA" }, h, OPTS).map((c) => c.id),
    ["s1:6", "s1:7"],
  );
  // Without a token on the card in play only its own id is dropped (old callers unchanged).
  assert.deepEqual(
    revealedPool({ id: "s1:5" }, h, OPTS).map((c) => c.id),
    ["s2:9", "s1:6", "s1:7"],
  );
});

// ---- minimum sample
test("a bucket below the minimum n gives no hint; at the minimum it does", () => {
  const base = many(40, 60, {});
  const r29 = hints(
    inPlay({ last6h_volume_share: 0 }),
    [...base, ...many(25, 4, { last6h_volume_share: 0 })],
    OPTS,
  );
  assert.equal(r29.hints.length, 0);
  assert.ok(r29.skipped.some((s) => s.feature === "last6h_volume_share" && s.reason === "too_few"));
  const r30 = hints(
    inPlay({ last6h_volume_share: 0 }),
    [...base, ...many(25, 5, { last6h_volume_share: 0 })],
    OPTS,
  );
  assert.equal(r30.hints.length, 1);
  assert.equal(r30.hints[0]?.bucket.n, 30);
  // minN is configurable.
  const r10 = hints(
    inPlay({ last6h_volume_share: 0 }),
    [...base, ...many(8, 2, { last6h_volume_share: 0 })],
    {
      ...OPTS,
      minN: 10,
    },
  );
  assert.equal(r10.hints[0]?.bucket.n, 10);
});

test("no revealed cards at all: no hints and no numbers made up", () => {
  const r = hints(inPlay({ last6h_volume_share: 0 }), [], OPTS);
  assert.deepEqual(r.hints, []);
  assert.equal(r.base.n, 0);
  assert.ok(r.skipped.every((s) => s.reason === "too_few"));
  const e = explainReveal(inPlay({}), "RUN", [], OPTS);
  assert.deepEqual(e.clues, []);
  assert.match(e.text.en, /None of this card's first-day clues leaned toward RUN/);
});

test("a bucket with no lean against the base rate gives no hint", () => {
  const r = hints(inPlay({}), history(), OPTS);
  // NEUTRAL buckets are 45–47.5% RUG vs a 47.5% base: under the 5-point lean.
  assert.equal(r.hints.length, 0);
  assert.ok(r.skipped.some((s) => s.reason === "no_lean"));
  assert.equal(hints(inPlay({}), history(), { ...OPTS, minLift: 0.01 }).hints.length > 0, true);
});

// ---- missing values
test("an unknown feature on the card in play is skipped, never read as zero", () => {
  const h = [
    ...many(40, 60, {}),
    ...many(40, 10, { sell_share: 0 }),
    ...many(40, 10, { last6h_volume_share: 0 }),
  ];
  const card = inPlay({ sell_share: null, last6h_volume_share: Number.NaN });
  const r = hints(card, h, OPTS);
  assert.ok(
    r.hints.every((x) => x.feature !== "sell_share" && x.feature !== "last6h_volume_share"),
  );
  assert.ok(r.skipped.some((s) => s.feature === "sell_share" && s.reason === "unknown"));
  assert.ok(r.skipped.some((s) => s.feature === "last6h_volume_share" && s.reason === "unknown"));
});

test("history cards with an unknown value are left out of that feature's bucket only", () => {
  const h = [
    ...many(40, 60, {}),
    ...many(40, 10, { sell_share: 0.7 }),
    ...many(50, 0, { sell_share: null }), // unknown sell share: not in any sell-share bucket
  ];
  const r = hints(inPlay({ sell_share: 0.65 }), h, OPTS);
  const hint = r.hints.find((x) => x.feature === "sell_share");
  assert.ok(hint);
  assert.equal(hint.bucket.n, 50);
  assert.equal(hint.bucket.rug, 40);
  // They still count in the base rate (they are revealed cards).
  assert.equal(r.base.n, 200);
});

test("detectiveVector reads only T0+24h values and keeps unknown as null", () => {
  const c: CardFeatures = {
    v: 1,
    venue: "pumpswap",
    graduated_in_window: null,
    price: {
      price_change_pct: -50,
      drawdown_from_high_pct: -70,
      runup_max_pct: 10,
      volatility_hourly: 0.2,
    },
    volume: {
      volume_usd: 20000,
      active_hours: 18,
      last6h_volume_share: null,
      first6h_volume_share: 0.8,
      top_hour_volume_share: 0.3,
      hours_since_last_trade: 0,
    },
    trades: null,
    liquidity: null,
    chart: [],
  };
  assert.deepEqual(detectiveVector(c), {
    last6h_volume_share: null,
    active_hours: 18,
    price_change_pct: -50,
    first6h_volume_share: 0.8,
    drawdown_from_high_pct: -70,
    sell_share: null,
  });
});

// ---- reveal
test("reveal names the clues that pointed to the true label and the ones that did not", () => {
  const h = history();
  const card = inPlay({ last6h_volume_share: 0, price_change_pct: 250 });
  const rug = explainReveal(card, "RUG", h, OPTS);
  assert.deepEqual(
    rug.clues.map((c) => c.feature),
    ["last6h_volume_share"],
  );
  assert.deepEqual(
    rug.against.map((c) => c.feature),
    ["price_change_pct"],
  );
  assert.equal(
    rug.text.en,
    "The clue that pointed to RUG: 0.00% of the day's volume in the last 6 hours. Of 50 earlier cards where the last 6 hours of the first day had under 0.1% of the day's volume, 80% were RUG by day 7 and 20% were still trading after 7 days.",
  );
  assert.match(
    rug.text.id,
    /^Petunjuk yang mengarah ke RUG: 0,00% volume hari itu ada di 6 jam terakhir\. Dari 50 kartu/,
  );
  assert.match(rug.note.en, /price had fallen below 10% of the card price, or trading had died/);
  const run = explainReveal(card, "RUN", h, OPTS);
  assert.deepEqual(
    run.clues.map((c) => c.feature),
    ["price_change_pct"],
  );
  assert.match(run.note.en, /still trading after 7 days\. It does not mean the token was safe/);
  assert.match(run.note.id, /masih diperdagangkan setelah 7 hari\. Bukan berarti token itu aman/);
});

test("no text uses advice or gambling wording, and RUN is never called safe", () => {
  const h = history();
  const card = inPlay({ last6h_volume_share: 0, price_change_pct: 250, sell_share: 0.9 });
  const texts: string[] = [];
  const r = hints(card, h, OPTS);
  for (const x of r.hints) texts.push(x.text.en, x.text.id, x.valueText.en, x.valueText.id);
  for (const label of ["RUG", "RUN"] as const) {
    const e = explainReveal(card, label, h, OPTS);
    texts.push(e.text.en, e.text.id);
  }
  for (const d of FEATURE_DEFS)
    for (const b of d.buckets)
      texts.push(b.phrase.en, b.phrase.id, d.definition.en, d.definition.id);
  const banned =
    /\b(safe|aman|buy|beli|invest|investasi|gamble|judi|bet|taruhan|should|sebaiknya|recommend)\b/i;
  for (const t of texts) assert.doesNotMatch(t, banned, t);
});

test("unknown rule version is an error, not a silent default", () => {
  assert.throws(
    () => hints(inPlay({}), history(), { ...OPTS, ruleVersion: "R9v9" }),
    /unknown rule version/,
  );
});

test("the 30-day rule reads 'day 30' in the sentences", () => {
  const h = history().map((c) => ({ ...c, ruleVersion: "R7v1" }));
  const r = hints(inPlay({ last6h_volume_share: 0 }), h, { ...OPTS, ruleVersion: "R7v1" });
  assert.match(r.hints[0]?.text.en ?? "", /RUG by day 30 and 20% were still trading after 30 days/);
});

test("CLI text report renders hints, sources and the reveal", () => {
  const h = history();
  const card = inPlay({ last6h_volume_share: 0, price_change_pct: 250 });
  const out = formatHints(hints(card, h, OPTS));
  assert.match(out, /^Hints \(D1v1, R6v1\); revealed cards used: 200, RUG 47\.5%/);
  assert.match(out, /EN: Of 50 earlier cards/);
  assert.match(out, /ID: Dari 50 kartu/);
  assert.match(
    out,
    /source: R6v1 \(7d\), D1v1 bucket 0 \[-inf, 0\.001\), 50 revealed cards \(set 1: 25, set 2: 25\)/,
  );
  const rev = formatReveal(explainReveal(card, "RUN", h, OPTS));
  assert.match(rev, /^Reveal: RUN/);
  assert.match(rev, /clues toward the true label:/);
  assert.match(rev, /clues that leaned the other way:/);
});
