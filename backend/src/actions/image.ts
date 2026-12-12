// The card image: an SVG built from card-safe values, rasterised to PNG with resvg (WASM, no
// native build) and the Geist font shipped in ./fonts (SIL OFL 1.1, see fonts/OFL.txt).
// Before the reveal it holds only T0+24h features; the reveal banner is added only for a closed day.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { ATTRIBUTION } from "@beagly/shared";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import type { ChartPoint } from "../data/features.ts";
import type { Fact } from "./card-text.ts";

export type Layout = "square" | "wide";

export interface CardImage {
  layout: Layout;
  number: number;
  disguise: number;
  venue: string;
  facts: Fact[];
  chart: ChartPoint[];
  /** Only for a revealed day. */
  reveal?: { label: "RUG" | "RUN"; name: string; symbol: string };
}

const SIZE: Record<Layout, [number, number]> = { square: [1080, 1080], wide: [1200, 630] };
const C = {
  bg: "#0f1115",
  panel: "#181b22",
  line: "#2a2f3a",
  text: "#f3f4f6",
  dim: "#9aa3b2",
  accent: "#f5b942",
  rug: "#ef4444",
  run: "#22c55e",
};

export const escapeXml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch] ?? ch,
  );

const text = (
  x: number,
  y: number,
  s: string,
  size: number,
  o: { fill?: string; weight?: number; anchor?: "start" | "middle" | "end" } = {},
) =>
  `<text x="${x}" y="${y}" font-family="Geist" font-size="${size}" font-weight="${o.weight ?? 400}" fill="${o.fill ?? C.text}" text-anchor="${o.anchor ?? "start"}">${escapeXml(s)}</text>`;

/** Hourly closes on a log scale, with the day-1 card price (index 100) as a dashed line. */
function chart(points: ChartPoint[], x: number, y: number, w: number, h: number): string {
  const frame = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="${C.panel}"/>`;
  const usable = points.filter((p) => p.c > 0 && p.hi > 0 && p.lo > 0);
  if (usable.length < 2)
    return (
      frame + text(x + w / 2, y + h / 2, "Chart unknown", 24, { fill: C.dim, anchor: "middle" })
    );
  const pad = 24;
  const lg = Math.log10;
  const lo = Math.min(lg(100), ...usable.map((p) => lg(p.lo)));
  const hi = Math.max(lg(100), ...usable.map((p) => lg(p.hi)));
  const span = hi - lo || 1;
  const maxH = Math.max(...usable.map((p) => p.h)) || 1;
  const px = (hr: number) => x + pad + ((w - 2 * pad) * hr) / maxH;
  const py = (v: number) => y + pad + (h - pad - 48) * (1 - (lg(v) - lo) / span);
  const path = usable
    .map((p, i) => `${i ? "L" : "M"}${px(p.h).toFixed(1)},${py(p.c).toFixed(1)}`)
    .join(" ");
  const base = py(100).toFixed(1);
  return (
    frame +
    `<line x1="${x + pad}" y1="${base}" x2="${x + w - pad}" y2="${base}" stroke="${C.dim}" stroke-width="2" stroke-dasharray="8 8"/>` +
    `<path d="${path}" fill="none" stroke="${C.accent}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>` +
    text(x + pad, y + h - 12, "hour 0", 18, { fill: C.dim }) +
    text(x + w - pad, y + h - 12, `hour ${maxH}`, 18, { fill: C.dim, anchor: "end" })
  );
}

function factsGrid(
  facts: Fact[],
  x: number,
  y: number,
  w: number,
  rowH: number,
  cols: number,
): string {
  const colW = w / cols;
  return facts
    .map((f, i) => {
      const cx = x + (i % cols) * colW;
      const cy = y + Math.floor(i / cols) * rowH;
      return (
        text(cx, cy + 26, f.label, 22, { fill: C.dim }) +
        text(cx, cy + 66, f.value, 36, { weight: 700 })
      );
    })
    .join("");
}

export function cardSvg(o: CardImage): string {
  const [W, H] = SIZE[o.layout];
  const m = o.layout === "square" ? 64 : 48;
  const parts: string[] = [
    `<rect width="${W}" height="${H}" fill="${C.bg}"/>`,
    text(m, m + 28, `BEAGLY · DAILY CHALLENGE #${o.number}`, 26, { fill: C.accent, weight: 700 }),
    text(m, m + 96, `Token #${o.disguise}`, o.layout === "square" ? 72 : 60, { weight: 700 }),
    text(m, m + 140, `on ${o.venue}, 24 hours after its pool opened`, 26, { fill: C.dim }),
  ];
  const footY = H - m;
  const banner = (y: number, size: number) => {
    if (!o.reveal)
      return text(m, y, "RUG or RUN? Still trading after 7 days = RUN", size, { weight: 700 });
    const col = o.reveal.label === "RUG" ? C.rug : C.run;
    return text(m, y, `${o.reveal.label}: ${o.reveal.name} ($${o.reveal.symbol})`, size, {
      fill: col,
      weight: 700,
    });
  };
  if (o.layout === "square") {
    parts.push(chart(o.chart, m, m + 176, W - 2 * m, 320));
    parts.push(factsGrid(o.facts, m, m + 516, W - 2 * m, 86, 2));
    parts.push(banner(footY - 56, 38));
  } else {
    parts.push(chart(o.chart, m, m + 172, 520, 270));
    parts.push(factsGrid(o.facts.slice(0, 6), m + 560, m + 160, W - 2 * m - 560, 92, 2));
    parts.push(banner(footY - 46, 30));
  }
  parts.push(
    text(m, footY, `${ATTRIBUTION.onchain.text} · ${ATTRIBUTION.api.text}`, 20, { fill: C.dim }),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

let ready: Promise<{ fonts: Uint8Array[] }> | undefined;
function init() {
  ready ??= (async () => {
    const require = createRequire(import.meta.url);
    await initWasm(readFileSync(require.resolve("@resvg/resvg-wasm/index_bg.wasm")));
    const font = (f: string) =>
      new Uint8Array(readFileSync(new URL(`./fonts/${f}`, import.meta.url)));
    return { fonts: [font("Geist-Regular.ttf"), font("Geist-Bold.ttf")] };
  })();
  return ready;
}

/**
 * Rendering takes ~0.2 s of synchronous WASM, which blocks the event loop of the whole server. A
 * day has a handful of distinct images (layout x reveal), so each SVG is rendered once and kept,
 * newest 32. Past days and reveals make hundreds of distinct images, so an uncached render only
 * happens when `canRender()` allows it (the caller's rate limit); otherwise this returns null.
 */
const pngCache = new Map<string, Promise<Uint8Array>>();
const PNG_CACHE_MAX = 32;

export function svgToPng(svg: string, canRender?: () => boolean): Promise<Uint8Array> | null {
  const key = createHash("sha256").update(svg).digest("hex");
  const hit = pngCache.get(key);
  if (hit) return hit;
  if (canRender && !canRender()) return null;
  const png = render(svg);
  pngCache.set(key, png);
  png.catch(() => pngCache.delete(key));
  while (pngCache.size > PNG_CACHE_MAX) pngCache.delete(pngCache.keys().next().value as string);
  return png;
}

async function render(svg: string): Promise<Uint8Array> {
  const { fonts } = await init();
  const r = new Resvg(svg, {
    font: { fontBuffers: fonts, defaultFontFamily: "Geist", sansSerifFamily: "Geist" },
  });
  try {
    const img = r.render();
    try {
      return img.asPng();
    } finally {
      img.free();
    }
  } finally {
    r.free();
  }
}
