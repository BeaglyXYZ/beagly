"use client";

import type { ChartPoint, Reveal, Side } from "@beagly/shared";
import { useEffect, useId, useState } from "react";

const CARD_H = 24;
const DAY7_H = 168;
const H = 44;

/**
 * The chart geometry, same scale as the landing's reveal mock: log price, piecewise time axis
 * (launch → card 0–12%, card → day 7 12–72%, day 7 → end 72–100%).
 */
function geometry(r: Reveal) {
  const all = [...r.chartToAnswer, ...r.chartAfter];
  const ys = all.map((p) => Math.log10(Math.max(p.c, 1e-9)));
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const maxH = Math.max(all[all.length - 1]?.h ?? 0, DAY7_H + 1);
  const x = (h: number) =>
    h <= CARD_H
      ? (h / CARD_H) * 12
      : h <= DAY7_H
        ? 12 + ((h - CARD_H) / (DAY7_H - CARD_H)) * 60
        : 72 + ((h - DAY7_H) / (maxH - DAY7_H)) * 28;
  const y = (c: number) => H - 3 - ((Math.log10(Math.max(c, 1e-9)) - lo) / (hi - lo || 1)) * 38;
  const pts = (ps: ChartPoint[]) =>
    ps.map((p) => `${x(p.h).toFixed(2)},${y(p.c).toFixed(2)}`).join(" ");
  const toCard = r.chartToAnswer.filter((p) => p.h <= CARD_H);
  const answer = r.chartToAnswer;
  const last = answer[answer.length - 1];
  const cardPoint = toCard[toCard.length - 1];
  return {
    answer: pts(answer),
    // Join "after" to the last answer point only when that point is at day 7; otherwise the
    // dotted line would cross into the answer zone.
    after: r.chartAfter.length
      ? pts(last && last.h >= DAY7_H - 1 ? [last, ...r.chartAfter] : r.chartAfter)
      : "",
    // Hours since launch of the last recorded candle before day 7 (a gap in the data).
    answerEndsAt: last && last.h < DAY7_H - 1 ? last.h : null,
    answerStartX: answer[0] ? x(answer[0].h) : 0,
    answerEndX: last ? x(last.h) : 0,
    cardX: x(CARD_H),
    d7X: x(DAY7_H),
    cardY: cardPoint ? y(cardPoint.c) : null,
    end: last ? { x: x(last.h), y: y(last.c) } : null,
  };
}

/**
 * The time-lapse: the line draws from launch through the card (24h) to day 7, the answer
 * (~1.5 s, left to right), then "what came after" fades in apart from it, dotted and dimmer.
 * With prefers-reduced-motion everything is shown at once.
 */
export function RevealChart({ reveal, outcome }: { reveal: Reveal; outcome: Side }) {
  const clipId = `reveal-clip-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setPlayed(true));
    return () => cancelAnimationFrame(id);
  }, []);

  if (reveal.chartToAnswer.length === 0) {
    return (
      <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-white/60">
        The price chart for this token was not recorded.
      </p>
    );
  }

  const g = geometry(reveal);
  const color = outcome === "RUG" ? "var(--rug)" : "var(--run)";
  const fade = (delay: number) => ({
    opacity: played ? 1 : 0,
    transitionDelay: `${delay}ms`,
  });

  return (
    <figure className="m-0">
      <figcaption className="mb-1 flex items-baseline justify-between text-[0.6875rem] text-white/50">
        <span>Price from launch, log scale</span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-3 rounded" style={{ background: color }} />
          the answer
        </span>
      </figcaption>
      <div className="relative">
        <svg
          className="block h-40 w-full overflow-visible"
          viewBox={`0 0 100 ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Price from launch to day 7: ${outcome} by day 7. Then what came after, not part of the answer.`}
        >
          <defs>
            <linearGradient id={`${clipId}-fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.3} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
            <clipPath id={clipId}>
              <rect
                x={0}
                y={-2}
                width={g.d7X + 1}
                height={H + 4}
                className="origin-left transition-transform duration-[1500ms] ease-out [transform-box:fill-box] motion-reduce:transition-none"
                style={{ transform: played ? "scaleX(1)" : "scaleX(0)" }}
              />
            </clipPath>
          </defs>

          {/* "What came after" zone, apart from the answer. */}
          <rect
            x={g.d7X}
            y={0}
            width={100 - g.d7X}
            height={H}
            fill="rgb(255 255 255 / 0.035)"
            className="transition-opacity duration-500 motion-reduce:transition-none motion-reduce:delay-0"
            style={fade(1500)}
          />

          {g.cardY !== null && (
            <line
              x1={0}
              x2={100}
              y1={g.cardY}
              y2={g.cardY}
              stroke="rgb(255 255 255 / 0.18)"
              strokeDasharray="2 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <line
            x1={g.cardX}
            x2={g.cardX}
            y1={0}
            y2={H}
            stroke="rgb(255 255 255 / 0.25)"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={g.d7X}
            x2={g.d7X}
            y1={0}
            y2={H}
            stroke={color}
            strokeOpacity={0.6}
            vectorEffect="non-scaling-stroke"
          />

          {g.after && (
            <polyline
              points={g.after}
              fill="none"
              stroke="rgb(255 255 255 / 0.45)"
              strokeWidth={1.5}
              strokeDasharray="1 4"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className="transition-opacity duration-700 motion-reduce:transition-none motion-reduce:delay-0"
              style={fade(1600)}
            />
          )}

          <g clipPath={`url(#${clipId})`}>
            {/* Filled under the answer line, as on the card. */}
            <polygon
              points={`${g.answerStartX},${H} ${g.answer} ${g.answerEndX},${H}`}
              fill={`url(#${clipId}-fill)`}
            />
            <polyline
              points={g.answer}
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        </svg>
        {g.end && (
          <span
            aria-hidden="true"
            className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity duration-300 motion-reduce:transition-none motion-reduce:delay-0"
            style={{
              left: `${g.end.x}%`,
              top: `${(g.end.y / H) * 100}%`,
              background: color,
              // The same glowing end point as the card's chart.
              boxShadow: `0 0 0 4px color-mix(in srgb, ${color} 22%, transparent), 0 0 12px color-mix(in srgb, ${color} 60%, transparent)`,
              ...fade(1450),
            }}
          />
        )}
        <span
          className="pointer-events-none absolute top-1 text-[0.65rem] font-medium uppercase tracking-wide text-white/55 transition-opacity duration-500 motion-reduce:transition-none motion-reduce:delay-0"
          style={{ left: `${g.d7X + 2}%`, ...fade(1600) }}
        >
          What came after
          <span className="block normal-case tracking-normal text-white/40">not the answer</span>
        </span>
      </div>
      <div className="relative mt-1 h-4 text-[0.625rem] text-white/40">
        <span className="absolute -translate-x-1/2" style={{ left: `${g.cardX}%` }}>
          Card
        </span>
        <span
          className="absolute -translate-x-1/2 font-semibold"
          style={{ left: `${g.d7X}%`, color }}
        >
          Day 7
        </span>
      </div>
      {g.answerEndsAt !== null && (
        <p className="mt-2 text-[0.6875rem] text-white/40">
          No price data was recorded from hour {g.answerEndsAt} to day 7.
        </p>
      )}
      {!g.after && (
        <p className="mt-2 text-[0.6875rem] text-white/40">
          No price data was recorded after day 7.
        </p>
      )}
    </figure>
  );
}
