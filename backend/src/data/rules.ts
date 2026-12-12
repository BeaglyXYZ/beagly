// RUG/RUN rules, versioned. Anyone can recompute a label from the pool's hourly OHLCV (USD) on
// CoinGecko: `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=T0+31d&limit=1000`.
// Spec: docs/research/dataset-feasibility.md §5. Changing a threshold means a new version.

export type Candle = [
  ts: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
];
export type Label = "RUG" | "RUN";

export interface Rule {
  /** Stored as outcomes.rule_version. */
  version: string;
  /** u16 written into the card's meta hash (packages/shared cardMetaHash). */
  code: number;
  horizonDays: number;
  /** RUG if p_end < priceFloor × p0. */
  priceFloor: number;
  /** RUG if daily volume < minDailyVolumeUsd on each of the last `deadDays` days before the horizon. */
  deadDays: number;
  minDailyVolumeUsd: number;
}

/** Historical mode, 30-day horizon. */
export const R7_V1: Rule = {
  version: "R7v1",
  code: 1,
  horizonDays: 30,
  priceFloor: 0.1,
  deadDays: 7,
  minDailyVolumeUsd: 100,
};

/** 7-day horizon: the rule card sets use (DEFAULT_RULE). */
export const R6_V1: Rule = {
  version: "R6v1",
  code: 2,
  horizonDays: 7,
  priceFloor: 0.1,
  deadDays: 3,
  minDailyVolumeUsd: 100,
};

export const RULES: readonly Rule[] = [R7_V1, R6_V1];

/** Rule for card sets: 7-day horizon (docs/research/horizon-study.md). R7v1 is still computed. */
export const DEFAULT_RULE = R6_V1;
/** Deck balance: 50:50 so no always-one-side strategy wins (horizon-study.md). */
export const DEFAULT_RUG_SHARE = 0.5;

const H = 3600;
const D = 24 * H;

/** Close of the last candle that starts before `ts` (forward fill: no trade, price stays). */
export function closeBefore(series: Candle[], ts: number): { close: number; ts: number } | null {
  let out: Candle | null = null;
  for (const c of series) {
    if (c[0] < ts) out = c;
    else break;
  }
  return out ? { close: out[4], ts: out[0] } : null;
}

/** Sum of volume of candles starting in [a, b). */
export function volumeBetween(series: Candle[], a: number, b: number): number {
  let v = 0;
  for (const c of series) if (c[0] >= a && c[0] < b) v += c[5];
  return v;
}

export interface RuleMetrics {
  p0: number;
  pEnd: number;
  ratio: number;
  /** Oldest first: dailyVolumes[deadDays-1] is the last 24h before the horizon. */
  dailyVolumes: number[];
}

export interface Outcome extends RuleMetrics {
  rule: string;
  label: Label;
  priceHit: boolean;
  volumeHit: boolean;
  horizonTs: number;
}

/** The label from already-computed metrics. */
export function labelFrom(rule: Rule, ratio: number, dailyVolumes: number[]) {
  const priceHit = ratio < rule.priceFloor;
  const last = dailyVolumes.slice(-rule.deadDays);
  const volumeHit = last.length === rule.deadDays && last.every((v) => v < rule.minDailyVolumeUsd);
  return { label: (priceHit || volumeHit ? "RUG" : "RUN") as Label, priceHit, volumeHit };
}

/**
 * Applies a rule to a pool's hourly series (sorted by ts, merged with any migration destination).
 * p0 = close of the last candle starting before T0+24h. p_end = close of the last candle starting
 * before T0+horizon. v_k = volume of candles starting in [end − k·24h, end − (k−1)·24h).
 * Returns null when there is no card price, or the horizon has not passed yet at `nowTs`.
 */
export function applyRule(rule: Rule, series: Candle[], t0: number, nowTs: number): Outcome | null {
  const end = t0 + rule.horizonDays * D;
  if (end > nowTs) return null;
  const p0 = closeBefore(series, t0 + D);
  const pEnd = closeBefore(series, end);
  if (!p0 || !pEnd || !(p0.close > 0)) return null;
  const dailyVolumes: number[] = [];
  for (let k = rule.deadDays; k >= 1; k--)
    dailyVolumes.push(volumeBetween(series, end - k * D, end - (k - 1) * D));
  const ratio = pEnd.close / p0.close;
  return {
    rule: rule.version,
    p0: p0.close,
    pEnd: pEnd.close,
    ratio,
    dailyVolumes,
    horizonTs: end,
    ...labelFrom(rule, ratio, dailyVolumes),
  };
}

/**
 * Merges a launchpad pool's series with its migration destination: per hour, volumes are summed
 * and the price comes from the pool with more volume that hour (dataset-feasibility.md §2).
 */
export function mergeSeries(a: Candle[], b: Candle[]): Candle[] {
  const m = new Map<number, Candle>();
  for (const c of a) m.set(c[0], [...c] as Candle);
  for (const c of b) {
    const x = m.get(c[0]);
    if (!x) m.set(c[0], [...c] as Candle);
    else {
      const pick = c[5] > x[5] ? c : x;
      m.set(c[0], [
        c[0],
        pick[1],
        Math.max(x[2], c[2]),
        Math.min(x[3], c[3]),
        pick[4],
        x[5] + c[5],
      ]);
    }
  }
  return [...m.values()].sort((p, q) => p[0] - q[0]);
}
