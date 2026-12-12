// Signal check (A11): which T0+24h card features separate RUG from RUN, and how well a simple,
// explainable model does against the base rate. Reads cards + outcomes; no API calls.
// Methods: per-feature bucket RUG rates and single-feature AUC (Mann-Whitney), L2 logistic
// regression and a depth-limited decision tree with stratified k-fold CV, plus a time split
// (train on earlier launch weeks, test on the latest ones).
import { createHash } from "node:crypto";
import type { Sql } from "./db.ts";
import type { CardFeatures } from "./features.ts";

export interface Row {
  pool: string;
  venue: string;
  week: string;
  y: 0 | 1; // 1 = RUG
  x: Record<string, number | null>;
}

const lg = (v: number | null | undefined) =>
  v === null || v === undefined ? null : Math.log10(1 + Math.max(0, v));

/** Numeric features from a card. Counts are log-scaled; shares and percentages are as stored. */
export function featureVector(c: CardFeatures): Record<string, number | null> {
  const t = c.trades;
  return {
    log_volume_usd: lg(c.volume.volume_usd),
    active_hours: c.volume.active_hours,
    price_change_pct: c.price.price_change_pct,
    drawdown_from_high_pct: c.price.drawdown_from_high_pct,
    log_runup_max_pct: lg(c.price.runup_max_pct),
    volatility_hourly: c.price.volatility_hourly,
    last6h_volume_share: c.volume.last6h_volume_share,
    first6h_volume_share: c.volume.first6h_volume_share,
    top_hour_volume_share: c.volume.top_hour_volume_share,
    hours_since_last_trade: c.volume.hours_since_last_trade,
    sell_share: t?.sell_share ?? null,
    sell_volume_share: t?.sell_volume_share ?? null,
    log_unique_wallets_sampled: t ? lg(t.unique_wallets) : null,
    trades_per_wallet: t?.trades_per_wallet ?? null,
    log_median_trade_usd: t ? lg(t.median_trade_usd) : null,
    top5_wallet_volume_share: t?.top5_wallet_volume_share ?? null,
    trades_all_sampled: t ? (t.complete ? 1 : 0) : null,
    lp_removes_24h: c.liquidity ? c.liquidity.lp_removes : null,
  };
}

export async function loadRows(sql: Sql, ruleVersion: string): Promise<Row[]> {
  // One card per token (the earliest pool), qualifying cards only.
  const rows = await sql`
    SELECT DISTINCT ON (c.base_token) c.pool_address, c.venue,
      to_char(c.launch_week, 'YYYY-MM-DD') AS week, c.features, o.label
    FROM cards c JOIN outcomes o ON o.pool_address = c.pool_address AND o.rule_version = ${ruleVersion}
    WHERE c.qualifies
    ORDER BY c.base_token, c.t0`;
  return rows.map((r) => ({
    pool: r.pool_address as string,
    venue: r.venue as string,
    week: r.week as string,
    y: r.label === "RUG" ? 1 : 0,
    x: featureVector(r.features as CardFeatures),
  }));
}

// ---- metrics
/** ROC AUC via the rank-sum statistic (ties get half credit). */
export function auc(scores: number[], y: (0 | 1)[]): number {
  const idx = scores.map((s, i) => [s, y[i] as 0 | 1] as const).sort((a, b) => a[0] - b[0]);
  let rankSumPos = 0;
  let nPos = 0;
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (
      j + 1 < idx.length &&
      (idx[j + 1] as readonly [number, 0 | 1])[0] === (idx[i] as readonly [number, 0 | 1])[0]
    )
      j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++)
      if ((idx[k] as readonly [number, 0 | 1])[1] === 1) {
        rankSumPos += avgRank;
        nPos++;
      }
    i = j + 1;
  }
  const nNeg = idx.length - nPos;
  if (nPos === 0 || nNeg === 0) return Number.NaN;
  return (rankSumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] as number) : 0;
};

// ---- design matrix
export interface Design {
  names: string[];
  fill: number[]; // median used for missing values
  mean: number[];
  sd: number[];
}

export function fitDesign(rows: Row[], names: string[], venues: string[]): Design {
  const cols = [...names, ...venues.map((v) => `venue_${v}`)];
  const raw = rows.map((r) => rawVector(r, names, venues));
  const fill = cols.map((_, j) =>
    median(raw.map((v) => v[j]).filter((x): x is number => x !== null)),
  );
  const filled = raw.map((v) => v.map((x, j) => x ?? (fill[j] as number)));
  const mean = cols.map(
    (_, j) => filled.reduce((s, v) => s + (v[j] as number), 0) / (filled.length || 1),
  );
  const sd = cols.map((_, j) => {
    const m = mean[j] as number;
    const s = Math.sqrt(
      filled.reduce((a, v) => a + ((v[j] as number) - m) ** 2, 0) / (filled.length || 1),
    );
    return s > 0 ? s : 1;
  });
  return { names: cols, fill, mean, sd };
}

function rawVector(r: Row, names: string[], venues: string[]): (number | null)[] {
  return [...names.map((n) => r.x[n] ?? null), ...venues.map((v) => (r.venue === v ? 1 : 0))];
}

export function transform(d: Design, r: Row, names: string[], venues: string[]): number[] {
  return rawVector(r, names, venues).map(
    (x, j) => ((x ?? (d.fill[j] as number)) - (d.mean[j] as number)) / (d.sd[j] as number),
  );
}

// ---- logistic regression (L2, batch gradient descent)
export function fitLogistic(X: number[][], y: (0 | 1)[], l2 = 1, iters = 800, lr = 0.2) {
  const p = X[0]?.length ?? 0;
  const w = new Array(p).fill(0);
  let b = Math.log((y.filter((v) => v).length + 1) / (y.filter((v) => !v).length + 1));
  const n = X.length;
  for (let it = 0; it < iters; it++) {
    const gw = new Array(p).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const xi = X[i] as number[];
      let z = b;
      for (let j = 0; j < p; j++) z += (w[j] as number) * (xi[j] as number);
      const e = 1 / (1 + Math.exp(-z)) - (y[i] as number);
      gb += e;
      for (let j = 0; j < p; j++) gw[j] += e * (xi[j] as number);
    }
    for (let j = 0; j < p; j++) w[j] -= lr * ((gw[j] as number) / n + (l2 * (w[j] as number)) / n);
    b -= (lr * gb) / n;
  }
  return {
    w,
    b,
    predict: (x: number[]) =>
      1 / (1 + Math.exp(-x.reduce((s, v, j) => s + v * (w[j] as number), b))),
  };
}

// ---- decision tree (Gini, depth-limited, numeric splits at quantiles)
type Tree = { leaf: number; n: number } | { f: number; t: number; l: Tree; r: Tree; n: number };

export function fitTree(X: number[][], y: (0 | 1)[], depth: number, minLeaf = 20): Tree {
  const n = y.length;
  const pos = y.reduce<number>((s, v) => s + v, 0);
  const leaf = { leaf: n ? pos / n : 0.5, n };
  if (depth === 0 || n < 2 * minLeaf || pos === 0 || pos === n) return leaf;
  const gini = (a: number, m: number) => (m ? 1 - (a / m) ** 2 - (1 - a / m) ** 2 : 0);
  let best: { f: number; t: number; g: number } | null = null;
  const p = X[0]?.length ?? 0;
  for (let f = 0; f < p; f++) {
    const vals = [...new Set(X.map((x) => x[f] as number))].sort((a, b) => a - b);
    const qs = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map(
      (q) => vals[Math.floor(q * (vals.length - 1))] as number,
    );
    for (const t of new Set(qs)) {
      let nl = 0;
      let pl = 0;
      for (let i = 0; i < n; i++)
        if (((X[i] as number[])[f] as number) <= t) {
          nl++;
          pl += y[i] as number;
        }
      const nr = n - nl;
      if (nl < minLeaf || nr < minLeaf) continue;
      const g = (nl * gini(pl, nl) + nr * gini(pos - pl, nr)) / n;
      if (!best || g < best.g) best = { f, t, g };
    }
  }
  if (!best || best.g >= gini(pos, n)) return leaf;
  const L: number[] = [];
  const R: number[] = [];
  X.forEach((x, i) => {
    ((x[best.f] as number) <= best.t ? L : R).push(i);
  });
  return {
    f: best.f,
    t: best.t,
    n,
    l: fitTree(
      L.map((i) => X[i] as number[]),
      L.map((i) => y[i] as 0 | 1),
      depth - 1,
      minLeaf,
    ),
    r: fitTree(
      R.map((i) => X[i] as number[]),
      R.map((i) => y[i] as 0 | 1),
      depth - 1,
      minLeaf,
    ),
  };
}

export const predictTree = (t: Tree, x: number[]): number =>
  "leaf" in t ? t.leaf : predictTree((x[t.f] as number) <= t.t ? t.l : t.r, x);

export function describeTree(t: Tree, names: string[], d: Design, indent = ""): string[] {
  if ("leaf" in t) return [`${indent}→ RUG ${(t.leaf * 100).toFixed(0)}% (n=${t.n})`];
  const raw = t.t * (d.sd[t.f] as number) + (d.mean[t.f] as number);
  const name = names[t.f] as string;
  return [
    `${indent}${name} ≤ ${raw.toFixed(3)} (n=${t.n})`,
    ...describeTree(t.l, names, d, `${indent}  `),
    `${indent}${name} > ${raw.toFixed(3)}`,
    ...describeTree(t.r, names, d, `${indent}  `),
  ];
}

// ---- evaluation
const rank = (s: string) => createHash("sha256").update(s).digest("hex");

export function stratifiedFolds(rows: Row[], k: number, seed: string): number[] {
  const fold = new Array(rows.length).fill(0);
  for (const cls of [0, 1]) {
    const idx = rows
      .map((r, i) => [r, i] as const)
      .filter(([r]) => r.y === cls)
      .sort((a, b) => rank(`${seed}|${a[0].pool}`).localeCompare(rank(`${seed}|${b[0].pool}`)));
    idx.forEach(([, i], j) => {
      fold[i] = j % k;
    });
  }
  return fold;
}

export interface Eval {
  auc: number;
  accuracy: number;
  majorityAccuracy: number;
  n: number;
}

type Model = "logistic" | "tree";

export function evaluate(
  train: Row[],
  test: Row[],
  names: string[],
  venues: string[],
  model: Model,
  treeDepth = 3,
): { scores: number[]; y: (0 | 1)[] } {
  const d = fitDesign(train, names, venues);
  const Xtr = train.map((r) => transform(d, r, names, venues));
  const ytr = train.map((r) => r.y);
  const Xte = test.map((r) => transform(d, r, names, venues));
  if (model === "logistic") {
    const m = fitLogistic(Xtr, ytr);
    return { scores: Xte.map(m.predict), y: test.map((r) => r.y) };
  }
  const t = fitTree(Xtr, ytr, treeDepth);
  return { scores: Xte.map((x) => predictTree(t, x)), y: test.map((r) => r.y) };
}

export function crossValidate(
  rows: Row[],
  names: string[],
  venues: string[],
  model: Model,
  k = 5,
  repeats = 5,
): Eval & { aucs: number[] } {
  const aucs: number[] = [];
  let correct = 0;
  let total = 0;
  const base = rows.reduce((s, r) => s + r.y, 0) / rows.length;
  // Threshold at the training base rate's majority side would be trivial; use 0.5 on probabilities
  // for logistic regression and the tree (both calibrated to the base rate).
  for (let rep = 0; rep < repeats; rep++) {
    const folds = stratifiedFolds(rows, k, `cv${rep}`);
    const scores = new Array(rows.length).fill(0);
    for (let f = 0; f < k; f++) {
      const tr = rows.filter((_, i) => folds[i] !== f);
      const teIdx = rows.map((_, i) => i).filter((i) => folds[i] === f);
      const r = evaluate(
        tr,
        teIdx.map((i) => rows[i] as Row),
        names,
        venues,
        model,
      );
      teIdx.forEach((i, j) => {
        scores[i] = r.scores[j];
      });
    }
    aucs.push(
      auc(
        scores,
        rows.map((r) => r.y),
      ),
    );
    rows.forEach((r, i) => {
      if ((scores[i] >= 0.5 ? 1 : 0) === r.y) correct++;
      total++;
    });
  }
  return {
    auc: aucs.reduce((s, a) => s + a, 0) / aucs.length,
    aucs,
    accuracy: correct / total,
    majorityAccuracy: Math.max(base, 1 - base),
    n: rows.length,
  };
}

export function bucketRates(rows: Row[], name: string, nb = 5) {
  const have = rows.filter((r) => r.x[name] !== null && r.x[name] !== undefined);
  const sorted = [...have].sort((a, b) => (a.x[name] as number) - (b.x[name] as number));
  const out: { lo: number; hi: number; n: number; rug: number }[] = [];
  for (let b = 0; b < nb; b++) {
    const part = sorted.slice(
      Math.floor((b * sorted.length) / nb),
      Math.floor(((b + 1) * sorted.length) / nb),
    );
    if (!part.length) continue;
    out.push({
      lo: (part[0] as Row).x[name] as number,
      hi: (part[part.length - 1] as Row).x[name] as number,
      n: part.length,
      rug: part.reduce((s, r) => s + r.y, 0),
    });
  }
  const a = auc(
    have.map((r) => r.x[name] as number),
    have.map((r) => r.y),
  );
  return { name, n: have.length, missing: rows.length - have.length, auc: a, buckets: out };
}

// ---- report
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "–");
const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "–");

export const FEATURES = Object.keys(
  featureVector({
    v: 1,
    venue: "",
    graduated_in_window: null,
    price: {
      price_change_pct: 0,
      drawdown_from_high_pct: 0,
      runup_max_pct: 0,
      volatility_hourly: 0,
    },
    volume: {
      volume_usd: 0,
      active_hours: 0,
      last6h_volume_share: 0,
      first6h_volume_share: 0,
      top_hour_volume_share: 0,
      hours_since_last_trade: 0,
    },
    trades: null,
    liquidity: null,
    chart: [],
  }),
);

export function signalReport(rows: Row[], ruleVersion: string): { md: string; json: unknown } {
  const venues = [...new Set(rows.map((r) => r.venue))].sort();
  const n = rows.length;
  const rug = rows.reduce((s, r) => s + r.y, 0);
  const lines: string[] = [];
  lines.push(`## ${ruleVersion}: n = ${n}, RUG ${rug} (${pct(rug, n)}), RUN ${n - rug}`, "");
  lines.push("| venue | n | RUG | RUG % |", "| --- | --- | --- | --- |");
  for (const v of venues) {
    const vr = rows.filter((r) => r.venue === v);
    const k = vr.reduce((s, r) => s + r.y, 0);
    lines.push(`| ${v} | ${vr.length} | ${k} | ${pct(k, vr.length)} |`);
  }
  const months = [...new Set(rows.map((r) => r.week.slice(0, 7)))].sort();
  lines.push("", "| launch month | n | RUG % |", "| --- | --- | --- |");
  for (const m of months) {
    const mr = rows.filter((r) => r.week.startsWith(m));
    lines.push(
      `| ${m} | ${mr.length} | ${pct(
        mr.reduce((s, r) => s + r.y, 0),
        mr.length,
      )} |`,
    );
  }
  const per = FEATURES.map((f) => bucketRates(rows, f)).sort(
    (a, b) => Math.abs(b.auc - 0.5) - Math.abs(a.auc - 0.5),
  );
  lines.push(
    "",
    "### Per feature (single-feature AUC; quintile buckets, RUG rate low → high)",
    "",
    "| feature | n | AUC | Q1 | Q2 | Q3 | Q4 | Q5 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const p of per)
    lines.push(
      `| ${p.name} | ${p.n} | ${f3(p.auc)} | ${p.buckets
        .map((b) => `${pct(b.rug, b.n)} (${f3(b.lo)}–${f3(b.hi)})`)
        .join(" | ")} |`,
    );
  const sets: [string, string[], string[]][] = [
    ["venue only", [], venues],
    ["OHLCV features", FEATURES.slice(0, 10), []],
    ["all features, no venue", FEATURES, []],
    ["all features + venue", FEATURES, venues],
  ];
  lines.push("", "### Models (5-fold stratified CV × 5 repeats)", "");
  lines.push("| model | features | CV AUC (min–max) | accuracy | majority-class accuracy |");
  lines.push("| --- | --- | --- | --- | --- |");
  const models: Record<string, unknown> = {};
  for (const model of ["logistic", "tree"] as const)
    for (const [label, names, vs] of sets) {
      const e = crossValidate(rows, names, vs, model);
      models[`${model}|${label}`] = e;
      lines.push(
        `| ${model === "tree" ? "tree depth 3" : "logistic L2"} | ${label} | ${f3(e.auc)} (${f3(Math.min(...e.aucs))}–${f3(Math.max(...e.aucs))}) | ${pct(e.accuracy * e.n, e.n)} | ${pct(e.majorityAccuracy * e.n, e.n)} |`,
      );
    }
  // Time split: earliest ~70% of launch weeks train, the rest test.
  const weeks = [...new Set(rows.map((r) => r.week))].sort();
  const cut = weeks[Math.floor(weeks.length * 0.7)] as string;
  const tr = rows.filter((r) => r.week < cut);
  const te = rows.filter((r) => r.week >= cut);
  lines.push(
    "",
    `### Time split (train launch weeks < ${cut}: n=${tr.length}; test ≥ ${cut}: n=${te.length})`,
    "",
  );
  lines.push("| model | features | test AUC | test RUG % |", "| --- | --- | --- | --- |");
  const teRug = te.reduce((s, r) => s + r.y, 0);
  const timeSplit: Record<string, number> = {};
  for (const model of ["logistic", "tree"] as const)
    for (const [label, names, vs] of sets.slice(1)) {
      if (!tr.length || !te.length) continue;
      const r = evaluate(tr, te, names, vs, model);
      const a = auc(r.scores, r.y);
      timeSplit[`${model}|${label}`] = a;
      lines.push(`| ${model} | ${label} | ${f3(a)} | ${pct(teRug, te.length)} |`);
    }
  // Coefficients and a tree on all rows, for interpretation.
  const names = FEATURES;
  const d = fitDesign(rows, names, venues);
  const X = rows.map((r) => transform(d, r, names, venues));
  const y = rows.map((r) => r.y);
  const lr = fitLogistic(X, y);
  const coefs = d.names
    .map((nm, j) => [nm, lr.w[j] as number] as const)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  lines.push("", "### Logistic coefficients (standardised; + = more RUG), fit on all rows", "");
  lines.push("| feature | coef |", "| --- | --- |");
  for (const [nm, w] of coefs) lines.push(`| ${nm} | ${w.toFixed(3)} |`);
  const tree = fitTree(X, y, 3);
  lines.push(
    "",
    "### Depth-3 tree, fit on all rows",
    "",
    "```",
    ...describeTree(tree, d.names, d),
    "```",
    "",
  );
  return {
    md: lines.join("\n"),
    json: { ruleVersion, n, rug, venues, perFeature: per, models, timeSplit, coefs },
  };
}
