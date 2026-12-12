// Horizon study: how the RUG/RUN label and its predictability change with the horizon and the
// thresholds, on the same qualifying cards (one per token). Recomputes labels from the stored
// hourly series with the R6/R7 rule shape; no API calls. Feeds the 7-day vs 30-day decision.
import type { Sql } from "./db.ts";
import type { CardFeatures } from "./features.ts";
import { loadSeries } from "./ohlcv.ts";
import { applyRule, type Rule } from "./rules.ts";
import { crossValidate, FEATURES, featureVector, type Row } from "./signal.ts";

export interface Variant {
  name: string;
  rule: Rule;
}

const variant = (
  name: string,
  horizonDays: number,
  deadDays: number,
  priceFloor = 0.1,
  minDailyVolumeUsd = 100,
): Variant => ({
  name,
  rule: { version: name, code: 0, horizonDays, priceFloor, deadDays, minDailyVolumeUsd },
});

export const VARIANTS: Variant[] = [
  variant("3d", 3, 2),
  variant("7d (R6v1)", 7, 3),
  variant("14d", 14, 5),
  variant("21d", 21, 7),
  variant("30d (R7v1)", 30, 7),
  // sensitivity of the 7-day rule
  variant("7d floor 0.2", 7, 3, 0.2),
  variant("7d floor 0.05", 7, 3, 0.05),
  variant("7d dead $500", 7, 3, 0.1, 500),
  variant("7d price only", 7, 99),
];

interface Card {
  pool: string;
  venue: string;
  month: string;
  t0: number;
  nowTs: number;
  x: Record<string, number | null>;
  labels: Record<string, 0 | 1 | null>;
  viaPrice: Record<string, boolean>;
}

async function loadCards(sql: Sql, variants: Variant[]): Promise<Card[]> {
  const rows = await sql`
    SELECT DISTINCT ON (c.base_token) c.pool_address, c.venue, c.t0,
      to_char(c.launch_week, 'YYYY-MM') AS month, c.features,
      extract(epoch FROM f.fetched_at)::bigint AS fetched
    FROM cards c
    JOIN ohlcv_fetches f ON f.pool_address = c.pool_address AND f.series_pool = c.pool_address
    WHERE c.qualifies
    ORDER BY c.base_token, c.t0`;
  const out: Card[] = [];
  for (const r of rows) {
    const { merged } = await loadSeries({ sql }, r.pool_address as string);
    const t0 = Number(r.t0);
    const nowTs = Number(r.fetched);
    const labels: Card["labels"] = {};
    const viaPrice: Card["viaPrice"] = {};
    for (const v of variants) {
      const o = applyRule(v.rule, merged, t0, nowTs);
      labels[v.name] = o ? (o.label === "RUG" ? 1 : 0) : null;
      viaPrice[v.name] = o?.priceHit ?? false;
    }
    out.push({
      pool: r.pool_address as string,
      venue: r.venue as string,
      month: r.month as string,
      t0,
      nowTs,
      x: featureVector(r.features as CardFeatures),
      labels,
      viaPrice,
    });
  }
  return out;
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
const f3 = (x: number) => x.toFixed(3);

function rowsFor(cards: Card[], name: string): Row[] {
  return cards
    .filter((c) => c.labels[name] !== null)
    .map((c) => ({
      pool: c.pool,
      venue: c.venue,
      week: c.month,
      y: c.labels[name] as 0 | 1,
      x: c.x,
    }));
}

export async function horizonReport(sql: Sql, variants = VARIANTS): Promise<string> {
  const cards = await loadCards(sql, variants);
  const venues = [...new Set(cards.map((c) => c.venue))].sort();
  const L: string[] = [];
  L.push(`Cards (qualifying, one per token): ${cards.length}`, "");
  L.push(
    "| variant | n | RUG % | via price | logistic AUC (5×5 CV) | accuracy | always-majority | tree AUC |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const v of variants) {
    const rows = rowsFor(cards, v.name);
    const rug = rows.reduce((s, r) => s + r.y, 0);
    const price = cards.filter((c) => c.labels[v.name] === 1 && c.viaPrice[v.name]).length;
    const lg = crossValidate(rows, FEATURES, venues, "logistic");
    const tr = crossValidate(rows, FEATURES, venues, "tree");
    L.push(
      `| ${v.name} | ${rows.length} | ${pct(rug, rows.length)} | ${pct(price, rug)} | ${f3(lg.auc)} (${f3(Math.min(...lg.aucs))}–${f3(Math.max(...lg.aucs))}) | ${pct(lg.accuracy * rows.length, rows.length)} | ${pct(lg.majorityAccuracy * rows.length, rows.length)} | ${f3(tr.auc)} |`,
    );
  }

  // How labels move between horizons (same tokens).
  const pairs: [string, string][] = [
    ["7d (R6v1)", "30d (R7v1)"],
    ["7d (R6v1)", "14d"],
    ["14d", "30d (R7v1)"],
  ];
  L.push(
    "",
    "| from → to | RUN→RUN | RUN→RUG | RUG→RUN | RUG→RUG |",
    "| --- | --- | --- | --- | --- |",
  );
  for (const [a, b] of pairs) {
    const both = cards.filter((c) => c.labels[a] !== null && c.labels[b] !== null);
    const k = (x: 0 | 1, y: 0 | 1) =>
      both.filter((c) => c.labels[a] === x && c.labels[b] === y).length;
    L.push(`| ${a} → ${b} | ${k(0, 0)} | ${k(0, 1)} | ${k(1, 0)} | ${k(1, 1)} |`);
  }

  // Stability: per venue and per launch month for the two candidates.
  for (const name of ["7d (R6v1)", "30d (R7v1)"]) {
    L.push(
      "",
      `### ${name} by venue`,
      "",
      "| venue | n | RUG % | logistic AUC |",
      "| --- | --- | --- | --- |",
    );
    for (const ven of venues) {
      const rows = rowsFor(cards, name).filter((r) => r.venue === ven);
      const rug = rows.reduce((s, r) => s + r.y, 0);
      const ok = rows.length >= 60 && rug >= 15 && rows.length - rug >= 15;
      const a = ok ? f3(crossValidate(rows, FEATURES, [ven], "logistic", 5, 3).auc) : "too few";
      L.push(`| ${ven} | ${rows.length} | ${pct(rug, rows.length)} | ${a} |`);
    }
    L.push("", `### ${name} by launch month`, "", "| month | n | RUG % |", "| --- | --- | --- |");
    for (const m of [...new Set(cards.map((c) => c.month))].sort()) {
      const rows = rowsFor(cards, name).filter((r) => r.week === m);
      L.push(
        `| ${m} | ${rows.length} | ${pct(
          rows.reduce((s, r) => s + r.y, 0),
          rows.length,
        )} |`,
      );
    }
  }

  // Deck supply at 60:40 for each candidate.
  L.push("", "| variant | RUG | RUN | max 60:40 deck |", "| --- | --- | --- | --- |");
  for (const v of variants.slice(0, 5)) {
    const rows = rowsFor(cards, v.name);
    const rug = rows.reduce((s, r) => s + r.y, 0);
    const run = rows.length - rug;
    const deck = Math.floor(Math.min(rug / 0.6, run / 0.4));
    L.push(`| ${v.name} | ${rug} | ${run} | ${deck} |`);
  }
  return L.join("\n");
}
