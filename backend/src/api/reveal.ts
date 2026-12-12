import { createHash } from "node:crypto";
import type { ChartPoint } from "@beagly/shared";
import type { Candle } from "../data/rules.ts";

const H = 3600;
const D = 86400;

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

export function revealCharts(
  series: Candle[],
  t0: number,
  p0: number,
  horizonDays: number,
  afterDays = 30,
): { chartToAnswer: ChartPoint[]; chartAfter: ChartPoint[] } {
  const start = Math.floor(t0 / H) * H;
  const answerEnd = t0 + horizonDays * D;
  const afterEnd = t0 + afterDays * D;
  const point = (c: Candle): ChartPoint => ({
    h: (c[0] - start) / H,
    o: round((c[1] / p0) * 100, 3),
    hi: round((c[2] / p0) * 100, 3),
    lo: round((c[3] / p0) * 100, 3),
    c: round((c[4] / p0) * 100, 3),
    v: round(c[5], 2),
  });
  return {
    chartToAnswer: series.filter((c) => c[0] >= start && c[0] < answerEnd).map(point),
    chartAfter: series.filter((c) => c[0] >= answerEnd && c[0] < afterEnd).map(point),
  };
}

export function cardAlias(setId: number, leafIndex: number): string {
  const h = createHash("sha256").update(`beagly:alias:v1|${setId}|${leafIndex}`).digest();
  return `Token #${String(h.readUInt32LE(0) % 10_000).padStart(4, "0")}`;
}

export function assertNoIdentity(json: string, secrets: readonly (string | null | undefined)[]) {
  for (const s of secrets)
    if (s && s.length >= 3 && json.includes(s))
      throw new Error("card leak: identity value in card");
}
