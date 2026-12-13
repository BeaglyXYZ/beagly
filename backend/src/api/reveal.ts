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

const FIXED_TEXT_KEYS = new Set(["alias", "venue", "part", "endpoint", "window", "provider"]);

export interface Identity {
  pool: string;
  mint: string;
  t0: string;
  symbol: string | null;
  poolName: string | null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function stringValues(v: unknown, out: string[]): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringValues(x, out);
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) if (!FIXED_TEXT_KEYS.has(k)) stringValues(x, out);
  return out;
}

export function assertNoIdentity(card: object, id: Identity) {
  const json = JSON.stringify(card);
  for (const s of [id.pool, id.mint, id.t0])
    if (s.length >= 3 && json.includes(s)) throw new Error("card leak: identity value in card");
  const names = [id.symbol, id.poolName].filter((s): s is string => Boolean(s?.trim()));
  if (names.length === 0) return;
  const words = names.map(
    (n) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(n.trim())}(?![\\p{L}\\p{N}])`, "iu"),
  );
  for (const v of stringValues(card, []))
    if (words.some((w) => w.test(v))) throw new Error("card leak: identity value in card");
}
