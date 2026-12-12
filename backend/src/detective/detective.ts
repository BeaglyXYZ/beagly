// The Detective: hints from rules and statistics, no LLM. A pure function over rows passed in.
//
// Leak rules (CLAUDE.md rule 4, backend/CLAUDE.md "Detective"):
// - Statistics come only from cards that are already revealed: a label is set AND revealedAt ≤ asOf
//   AND the card used the same rule version. Unrevealed cards are ignored even if a label is
//   passed in.
// - The card in play is never in the statistics, even if the caller passes it in the history, and
//   neither is any other card of the same base token when both carry `token`.
// - The card in play is read only through its six T0+24h values (detectiveVector); its outcome is
//   not an input to hints(). explainReveal() takes the true label only to pick which hints pointed
//   toward it, and still computes every number without the card itself.
import { type Label, RULES } from "../data/rules.ts";
import {
  bucketIndex,
  DETECTIVE_VERSION,
  FEATURE_DEFS,
  type FeatureDef,
  type FeatureKey,
  type Text,
  type Vector,
} from "./features.ts";

export interface CardInPlay {
  /** Caller's opaque id (e.g. "set:leaf"); used only to keep the card out of the statistics. */
  id: string;
  /** Base token mint: every history card of the same token is left out too (same answer). */
  token?: string;
  x: Vector;
}

export interface HistoryCard {
  id: string;
  /** Base token mint, to leave out every card of the card in play's token. */
  token?: string;
  /** Card set the card was played in, for the source line. */
  setId: number | null;
  x: Vector;
  ruleVersion: string;
  /** Null when unknown or not to be used. Counted only when revealedAt is set and ≤ asOf. */
  label: Label | null;
  /** Unix seconds the answer became public (round closed); null = not revealed. */
  revealedAt: number | null;
}

export interface Options {
  ruleVersion: string;
  /** Unix seconds; only cards revealed at or before this count. */
  asOf: number;
  /** Minimum cards in a bucket before a hint is shown (default 30). */
  minN?: number;
  /** Minimum |bucket RUG rate − overall RUG rate| for a hint to be shown (default 0.05). */
  minLift?: number;
  /** Hints returned (default 3). */
  maxHints?: number;
}

export interface Stat {
  n: number;
  rug: number;
  run: number;
  rugRate: number;
}

export interface Source {
  detectiveVersion: string;
  ruleVersion: string;
  horizonDays: number;
  rule: Text;
  feature: { key: FeatureKey; definition: Text; data: string; window: string };
  bucket: { index: number; lo: number | null; hi: number | null };
  /** The revealed cards behind the numbers: ids in this bucket, and how many per card set. */
  cards: { n: number; ids: string[]; bySet: Record<string, number> };
  revealedAsOf: number;
}

export interface Hint {
  feature: FeatureKey;
  /** The card's own T0+24h value. */
  value: number;
  valueText: Text;
  bucket: Stat & { index: number; phrase: Text };
  base: Stat;
  /** Which way this bucket leans against the overall rate. */
  pointsTo: Label;
  lift: number;
  text: Text;
  source: Source;
}

export interface HintResult {
  detectiveVersion: string;
  ruleVersion: string;
  base: Stat;
  hints: Hint[];
  /** Features with no hint and why (unknown value, too few cards, no lean). */
  skipped: { feature: FeatureKey; reason: "unknown" | "too_few" | "no_lean" }[];
}

function ruleOf(version: string) {
  const r = RULES.find((x) => x.version === version);
  if (!r) throw new Error(`unknown rule version ${version}`);
  return r;
}

const stat = (labels: Label[]): Stat => {
  const rug = labels.filter((l) => l === "RUG").length;
  return {
    n: labels.length,
    rug,
    run: labels.length - rug,
    rugRate: labels.length ? rug / labels.length : 0,
  };
};

const pct = (x: number) => Math.round(x * 100);
const nEn = (n: number) => n.toLocaleString("en-US");
const nId = (n: number) => n.toLocaleString("id-ID");

/** The revealed cards the statistics may use for this card in play. */
export function revealedPool(
  card: { id: string; token?: string },
  history: HistoryCard[],
  o: Options,
): HistoryCard[] {
  return history.filter(
    (h) =>
      h.id !== card.id &&
      !(card.token !== undefined && h.token === card.token) &&
      h.ruleVersion === o.ruleVersion &&
      h.label !== null &&
      h.revealedAt !== null &&
      h.revealedAt <= o.asOf,
  );
}

export function ruleText(
  horizonDays: number,
  floor: number,
  deadDays: number,
  minUsd: number,
): Text {
  return {
    en: `RUG if, at day ${horizonDays}, the price was below ${floor * 100}% of the card price, or daily volume was under $${minUsd} on each of the last ${deadDays} days; otherwise RUN (still trading after ${horizonDays} days).`,
    id: `RUG jika pada hari ke-${horizonDays} harga di bawah ${floor * 100}% harga kartu, atau volume harian di bawah $${minUsd} pada ${deadDays} hari terakhir; selain itu RUN (masih diperdagangkan setelah ${horizonDays} hari).`,
  };
}

function sentence(phrase: Text, s: Stat, days: number): Text {
  return {
    en: `Of ${nEn(s.n)} earlier cards where ${phrase.en}, ${pct(s.rugRate)}% were RUG by day ${days} and ${100 - pct(s.rugRate)}% were still trading after ${days} days.`,
    id: `Dari ${nId(s.n)} kartu sebelumnya yang ${phrase.id}, ${pct(s.rugRate)}% RUG dalam ${days} hari dan ${100 - pct(s.rugRate)}% masih diperdagangkan setelah ${days} hari.`,
  };
}

function finite(x: number): number | null {
  return Number.isFinite(x) ? x : null;
}

/** Every candidate hint for this card, before minLift and maxHints are applied. */
function candidates(card: CardInPlay, pool: HistoryCard[], o: Options) {
  const rule = ruleOf(o.ruleVersion);
  const minN = o.minN ?? 30;
  const base = stat(pool.map((h) => h.label as Label));
  const out: Hint[] = [];
  const skipped: HintResult["skipped"] = [];
  for (const def of FEATURE_DEFS) {
    const v = card.x[def.key];
    if (v === null || v === undefined || !Number.isFinite(v)) {
      skipped.push({ feature: def.key, reason: "unknown" });
      continue;
    }
    const bi = bucketIndex(def, v);
    // Cards with an unknown value for this feature are not in any bucket.
    const inBucket = pool.filter((h) => {
      const hv = h.x[def.key];
      return hv !== null && hv !== undefined && Number.isFinite(hv) && bucketIndex(def, hv) === bi;
    });
    const s = stat(inBucket.map((h) => h.label as Label));
    if (s.n < minN || bi < 0) {
      skipped.push({ feature: def.key, reason: "too_few" });
      continue;
    }
    out.push(makeHint(def, v, bi, s, base, inBucket, rule, o));
  }
  return { base, out, skipped };
}

function makeHint(
  def: FeatureDef,
  v: number,
  bi: number,
  s: Stat,
  base: Stat,
  inBucket: HistoryCard[],
  rule: ReturnType<typeof ruleOf>,
  o: Options,
): Hint {
  const b = def.buckets[bi] as FeatureDef["buckets"][number];
  const bySet: Record<string, number> = {};
  for (const h of inBucket) {
    const k = h.setId === null ? "none" : String(h.setId);
    bySet[k] = (bySet[k] ?? 0) + 1;
  }
  const lift = s.rugRate - base.rugRate;
  return {
    feature: def.key,
    value: v,
    valueText: def.format(v),
    bucket: { ...s, index: bi, phrase: b.phrase },
    base,
    pointsTo: lift >= 0 ? "RUG" : "RUN",
    lift,
    text: sentence(b.phrase, s, rule.horizonDays),
    source: {
      detectiveVersion: DETECTIVE_VERSION,
      ruleVersion: rule.version,
      horizonDays: rule.horizonDays,
      rule: ruleText(rule.horizonDays, rule.priceFloor, rule.deadDays, rule.minDailyVolumeUsd),
      feature: { key: def.key, definition: def.definition, data: def.data, window: def.window },
      bucket: { index: bi, lo: finite(b.lo), hi: finite(b.hi) },
      cards: { n: inBucket.length, ids: inBucket.map((h) => h.id), bySet },
      revealedAsOf: o.asOf,
    },
  };
}

const order = (a: Hint, b: Hint) =>
  Math.abs(b.lift) - Math.abs(a.lift) ||
  Math.abs((byKey(b.feature).aucR6 ?? 0.5) - 0.5) - Math.abs((byKey(a.feature).aucR6 ?? 0.5) - 0.5);
const byKey = (k: FeatureKey) => FEATURE_DEFS.find((f) => f.key === k) as FeatureDef;

/** Hints for a card in play: 0–maxHints, strongest lean first. */
export function hints(card: CardInPlay, history: HistoryCard[], o: Options): HintResult {
  const pool = revealedPool(card, history, o);
  const { base, out, skipped } = candidates(card, pool, o);
  const minLift = o.minLift ?? 0.05;
  const keep: Hint[] = [];
  for (const h of out) {
    if (Math.abs(h.lift) < minLift) skipped.push({ feature: h.feature, reason: "no_lean" });
    else keep.push(h);
  }
  keep.sort(order);
  return {
    detectiveVersion: DETECTIVE_VERSION,
    ruleVersion: o.ruleVersion,
    base,
    hints: keep.slice(0, o.maxHints ?? 3),
    skipped,
  };
}

export interface RevealResult {
  detectiveVersion: string;
  ruleVersion: string;
  label: Label;
  base: Stat;
  /** Hints that leaned toward the true label: "the clue you missed", strongest first. */
  clues: Hint[];
  /** Hints that leaned the other way: the card looked misleading here. */
  against: Hint[];
  text: Text;
  /** Always shown: what RUN and RUG mean, so RUN is never read as "safe". */
  note: Text;
}

/** After the reveal: which of the card's own features pointed toward what happened. */
export function explainReveal(
  card: CardInPlay,
  label: Label,
  history: HistoryCard[],
  o: Options,
): RevealResult {
  const rule = ruleOf(o.ruleVersion);
  const pool = revealedPool(card, history, o);
  const { base, out } = candidates(card, pool, o);
  const minLift = o.minLift ?? 0.05;
  const leaning = out.filter((h) => Math.abs(h.lift) >= minLift).sort(order);
  const clues = leaning.filter((h) => h.pointsTo === label).slice(0, o.maxHints ?? 3);
  const against = leaning.filter((h) => h.pointsTo !== label).slice(0, o.maxHints ?? 3);
  const d = rule.horizonDays;
  const top = clues[0];
  const text: Text = top
    ? {
        en: `The clue that pointed to ${label}: ${top.valueText.en}. ${top.text.en}`,
        id: `Petunjuk yang mengarah ke ${label}: ${top.valueText.id}. ${top.text.id}`,
      }
    : {
        en: `None of this card's first-day clues leaned toward ${label} among earlier revealed cards.`,
        id: `Tidak ada petunjuk hari pertama kartu ini yang condong ke ${label} di antara kartu yang sudah dibuka.`,
      };
  const note: Text =
    label === "RUN"
      ? {
          en: `RUN means the token was still trading after ${d} days. It does not mean the token was safe; many stop trading later.`,
          id: `RUN berarti token masih diperdagangkan setelah ${d} hari. Bukan berarti token itu aman; banyak yang berhenti diperdagangkan sesudahnya.`,
        }
      : {
          en: `RUG means that by day ${d} the price had fallen below ${rule.priceFloor * 100}% of the card price, or trading had died.`,
          id: `RUG berarti pada hari ke-${d} harga sudah di bawah ${rule.priceFloor * 100}% harga kartu, atau trading sudah mati.`,
        };
  return {
    detectiveVersion: DETECTIVE_VERSION,
    ruleVersion: o.ruleVersion,
    label,
    base,
    clues,
    against,
    text,
    note,
  };
}
