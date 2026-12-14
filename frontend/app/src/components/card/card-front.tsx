"use client";

import type { DisguisedCard, PublicSource } from "@beagly/shared";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ArrowLeftRight } from "lucide-react";
import { useId, useRef, useState } from "react";
import { cardPages, type Fact } from "./facts";

/** Closing prices as points in a 100 x 40 box (the same scale as chartLine). */
function chartPoints(points: { c: number }[]) {
  const cs = points.map((p) => p.c);
  const min = Math.min(...cs);
  const max = Math.max(...cs);
  const last = points.length - 1 || 1;
  return points.map((p, i) => ({
    x: (i / last) * 100,
    y: 38 - ((p.c - min) / (max - min || 1)) * 34,
  }));
}

/** Closing prices as an SVG polyline in a 100 x 40 box. */
export function chartLine(points: { c: number }[]) {
  return chartPoints(points)
    .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(" ");
}

/**
 * The card's surface: a lit top edge and a faint accent glow in the corner. Shared with every
 * panel that should read as the same card (the reveal's chart, for one).
 */
export const CARD_SURFACE =
  "rounded-3xl border border-white/10 bg-[radial-gradient(120%_70%_at_100%_0%,rgb(255_181_71/0.10),transparent_55%),linear-gradient(180deg,rgb(255_255_255/0.035),transparent_40%)] bg-surface-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_24px_48px_-16px_rgb(0_0_0/0.8)]";

/** A short line under each headline number. */
const CAPTION: Record<string, string> = {
  change: "Launch to hour 24",
  drawdown: "Below the day-1 peak",
};

/** Red for a fall, green for a rise; only the two headline numbers are coloured. */
const tone = (value: string) =>
  value.startsWith("−")
    ? "text-rug"
    : value.startsWith("+") || value.startsWith("×")
      ? "text-run"
      : "";

/**
 * The front of a card: a real Solana token as it looked 24 hours after launch, disguised
 * ("Token #4821"). Only T0+24h values (no answer leaks). Every number is tappable and shows where
 * it came from (the card's PublicSource for that part). No link to the token's page here.
 *
 * The chart is filled, with a dashed line at the launch price and a dot at hour 24. The details
 * come in pages (tabs, never a sideways drag, which is the RUG/RUN swipe): two big headline
 * numbers first, then three pages of four.
 */
export function CardFront({ card, className = "" }: { card: DisguisedCard; className?: string }) {
  const pages = cardPages(card);
  const gradId = useId();
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Fact | null>(null);
  const root = useRef<HTMLElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);

  /** The active tab's box, for the pill that slides under it. */
  const tabBox = (i: number) => {
    const tab = root.current?.querySelectorAll<HTMLElement>('[role="tab"]')[i];
    return tab ? { x: tab.offsetLeft, width: tab.offsetWidth } : null;
  };

  // Place the pill under the first tab without animating.
  useGSAP(
    () => {
      const box = tabBox(0);
      if (box && pill.current) gsap.set(pill.current, box);
    },
    { scope: root },
  );

  const { contextSafe } = useGSAP({ scope: root });

  /**
   * Switches page with GSAP: the pill slides to the tab, the old page drifts up and fades, the
   * new page's numbers rise in one after another. Instant for prefers-reduced-motion.
   */
  const show = contextSafe((i: number) => {
    setOpen(null);
    if (i === shown.current) return;
    const from = shown.current;
    shown.current = i;
    setPage(i);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const panels = root.current?.querySelectorAll<HTMLElement>('[role="tabpanel"]');
    const box = tabBox(i);
    if (!panels || !box || !pill.current) return;
    if (still) {
      gsap.set(pill.current, box);
      gsap.set(panels[from], { autoAlpha: 0 });
      gsap.set(panels[i], { autoAlpha: 1 });
      return;
    }
    gsap.to(pill.current, { ...box, duration: 0.35, ease: "power3.out" });
    // A plain crossfade: the old page fades out as the new one fades in, nothing moves.
    gsap.to(panels[from], { autoAlpha: 0, duration: 0.2, ease: "power1.out", overwrite: true });
    gsap.fromTo(
      panels[i],
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.25, ease: "power1.out", overwrite: true },
    );
  });

  // The chart draws itself from launch to hour 24 the first time the card is on screen (cards
  // further down the feed are already mounted, so it waits for them to be seen).
  useGSAP(
    () => {
      const el = plot.current;
      if (!el) return;
      const dot = el.querySelector("[data-end-dot]");
      const hidden = "inset(-20% 100% -20% 0)";
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        gsap.set(el, { clipPath: "none" });
        return;
      }
      gsap.set(el, { clipPath: hidden });
      if (dot) gsap.set(dot, { scale: 0, autoAlpha: 0 });
      const io = new IntersectionObserver(
        ([e]) => {
          if (!e?.isIntersecting) return;
          io.disconnect();
          const tl = gsap.timeline();
          tl.fromTo(
            el,
            { clipPath: hidden },
            { clipPath: "inset(-20% -6% -20% 0)", duration: 1.4, ease: "power2.inOut" },
          );
          if (dot)
            tl.to(dot, { scale: 1, autoAlpha: 1, duration: 0.35, ease: "power2.out" }, "-=0.15");
        },
        { threshold: 0.5 },
      );
      // Watch the card, not the chart: the chart is clipped to nothing until it draws, and a
      // clipped element never counts as on screen.
      io.observe(root.current ?? el);
      return () => io.disconnect();
    },
    { scope: root },
  );

  // The source note pops up from the number.
  useGSAP(
    () => {
      if (!open) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      gsap.from("[data-source-note]", {
        autoAlpha: 0,
        y: 12,
        scale: 0.97,
        duration: 0.28,
        ease: "power3.out",
      });
    },
    { scope: root, dependencies: [open] },
  );

  const source = (f: Fact): PublicSource | undefined =>
    card.sources.find((s) => s.part.split(",").includes(f.part.split(",")[0] ?? ""));

  const pts = chartPoints(card.features.chart);
  const line = chartLine(card.features.chart);
  const first = pts[0];
  const last = pts[pts.length - 1];

  return (
    <article
      ref={root}
      data-tour="card"
      className={`relative flex flex-col gap-3 p-4 ${CARD_SURFACE} ${className}`}
    >
      <header className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{card.alias}</h2>
        {/* Where the token traded (its DEX), with a swap icon. */}
        <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] pr-2.5 pl-1 text-[0.6875rem] font-medium text-white/75">
          <span className="grid size-4 place-items-center rounded-full bg-accent/15 text-accent">
            <ArrowLeftRight size={10} strokeWidth={2.4} aria-hidden />
          </span>
          {card.features.venue}
        </span>
      </header>

      <div>
        <p className="mb-1 text-[0.6875rem] text-white/50">Price, first 24 hours</p>
        <div ref={plot} data-tour="chart" className="relative">
          <svg
            className="h-24 w-full overflow-visible"
            viewBox="0 0 100 40"
            preserveAspectRatio="none"
            role="img"
            aria-label="Price chart of the first 24 hours"
          >
            <defs>
              <linearGradient id={`${gradId}-fill`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.32} />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <polygon points={`0,40 ${line} 100,40`} fill={`url(#${gradId}-fill)`} />
            {first && (
              // The launch price, so the line reads as above or below where it started.
              <line
                x1={0}
                x2={100}
                y1={first.y}
                y2={first.y}
                stroke="white"
                strokeOpacity={0.18}
                strokeDasharray="2 3"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <polyline
              points={line}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={2}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {last && (
            <span
              data-end-dot
              aria-hidden
              className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_0_4px_rgb(255_181_71/0.2),0_0_12px_rgb(255_181_71/0.6)]"
              style={{ left: `${last.x}%`, top: `${(last.y / 40) * 100}%` }}
            />
          )}
        </div>
        <div className="mt-1 flex justify-between text-[0.625rem] text-white/35">
          <span>Launch</span>
          <span>24h</span>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Card details"
        data-tour="tabs"
        className="relative grid grid-cols-4 gap-1"
      >
        <span
          ref={pill}
          aria-hidden
          className="absolute top-0 left-0 h-7 rounded-full bg-white/12"
        />
        {pages.map((p, i) => (
          <button
            key={p.title}
            type="button"
            role="tab"
            aria-selected={i === page}
            onClick={() => show(i)}
            className={`relative h-7 w-full rounded-full px-2 text-xs font-medium transition-colors duration-300 motion-reduce:transition-none ${
              i === page ? "text-white" : "text-white/50 hover:text-white/80"
            }`}
          >
            {p.title}
          </button>
        ))}
      </div>

      {/* Every page sits in the same grid cell, so the card keeps the height of the tallest one. */}
      <div className="grid">
        {pages.map((p, i) => (
          <div
            key={p.title}
            role="tabpanel"
            aria-label={p.title}
            className="col-start-1 row-start-1"
            // Hidden pages start hidden; GSAP owns opacity and visibility after that.
            style={i === 0 ? undefined : { opacity: 0, visibility: "hidden" }}
          >
            <dl
              className={`m-0 grid h-full grid-cols-2 gap-x-4 ${
                i === 0 ? "content-center gap-y-1" : "gap-y-2"
              }`}
            >
              {p.facts.map((f) => (
                <div key={f.key}>
                  <button
                    type="button"
                    tabIndex={i === page ? 0 : -1}
                    onClick={() => setOpen(f)}
                    className="w-full text-left"
                    aria-label={`${f.label}: ${f.value}. Show where this number comes from`}
                  >
                    <dt className="text-[0.6875rem] leading-4 text-white/50">{f.label}</dt>
                    <dd
                      className={`m-0 font-semibold underline decoration-white/20 decoration-dotted underline-offset-4 ${
                        i === 0
                          ? `mt-1 text-[2rem] leading-9 tracking-tight ${tone(f.value)}`
                          : "text-[0.9375rem] leading-5"
                      }`}
                    >
                      {f.value}
                    </dd>
                    {i === 0 && CAPTION[f.key] && (
                      <p className="mt-1.5 text-[0.6875rem] text-white/40">{CAPTION[f.key]}</p>
                    )}
                  </button>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>

      {open && (
        <div
          data-source-note
          className="absolute inset-x-3 bottom-3 z-10 rounded-2xl border border-line bg-surface p-4 text-sm shadow-xl"
          role="dialog"
          aria-label={open.label}
        >
          <div className="mb-2 flex items-start justify-between gap-3">
            <p className="font-semibold">
              {open.label}: {open.value}
            </p>
            <button
              type="button"
              onClick={() => setOpen(null)}
              className="text-white/60 hover:text-white"
              aria-label="Close"
            >
              ✕
            </button>
          </div>
          <p className="mb-2 text-white/75">{open.help}</p>
          {source(open) ? (
            <p className="text-xs text-white/55">
              From {source(open)?.provider}:{" "}
              <code className="break-all text-white/70">{source(open)?.endpoint}</code>,{" "}
              {source(open)?.window}.
            </p>
          ) : (
            <p className="text-xs text-white/55">Source not recorded.</p>
          )}
        </div>
      )}
    </article>
  );
}
