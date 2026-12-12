// Plain-text rendering of Detective output for the dev CLI.
import type { Hint, HintResult, RevealResult } from "./detective.ts";

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

function hintLines(h: Hint, i: number): string[] {
  const s = h.source;
  const sets = Object.entries(s.cards.bySet)
    .map(([k, n]) => `${k === "none" ? "no set" : `set ${k}`}: ${n}`)
    .join(", ");
  return [
    `${i + 1}. [${h.feature}] this card: ${h.valueText.en} (raw ${h.value})`,
    `   EN: ${h.text.en}`,
    `   ID: ${h.text.id}`,
    `   leans ${h.pointsTo}: bucket ${h.bucket.rug}/${h.bucket.n} RUG (${pct(h.bucket.rugRate)}) vs all ${h.base.rug}/${h.base.n} (${pct(h.base.rugRate)})`,
    `   source: ${s.ruleVersion} (${s.horizonDays}d), ${s.detectiveVersion} bucket ${s.bucket.index} [${s.bucket.lo ?? "-inf"}, ${s.bucket.hi ?? "inf"}), ${s.cards.n} revealed cards (${sets}); ${s.feature.data}`,
  ];
}

export function formatHints(r: HintResult): string {
  const L = [
    `Hints (${r.detectiveVersion}, ${r.ruleVersion}); revealed cards used: ${r.base.n}, RUG ${pct(r.base.rugRate)}`,
  ];
  if (!r.hints.length) L.push("  (no hint passes the minimum sample and lean)");
  r.hints.forEach((h, i) => {
    L.push(...hintLines(h, i));
  });
  if (r.skipped.length)
    L.push(`skipped: ${r.skipped.map((s) => `${s.feature}=${s.reason}`).join(", ")}`);
  return L.join("\n");
}

export function formatReveal(r: RevealResult): string {
  const L = [
    `Reveal: ${r.label}`,
    `  EN: ${r.text.en}`,
    `  ID: ${r.text.id}`,
    `  note EN: ${r.note.en}`,
    `  note ID: ${r.note.id}`,
  ];
  if (r.clues.length) {
    L.push("clues toward the true label:");
    r.clues.forEach((h, i) => {
      L.push(...hintLines(h, i));
    });
  }
  if (r.against.length) {
    L.push("clues that leaned the other way:");
    r.against.forEach((h, i) => {
      L.push(...hintLines(h, i));
    });
  }
  return L.join("\n");
}
