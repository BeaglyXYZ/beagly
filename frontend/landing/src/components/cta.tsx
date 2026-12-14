"use client";

import type { DisguisedCard } from "@beagly/shared";
import { useEffect, useRef, useState } from "react";
import styles from "./cta.module.css";
import hero from "./hero.module.css";
import { line } from "./phone-card";

// The closing call to play, like hellonear's "Ready to meet your Mind?": the copy on the left and
// Beagly running in from the right (wind and dust behind him), the phone in his paw playing a round of
// the game.

/** The phone screen in /cta/beagly-run.webp, in % of the picture: top left, top right, bottom
 * right, bottom left (measured from the green screen of the source render). */
const SCREEN = [
  [2.75, 43.62],
  [11.97, 42.73],
  [17.04, 61.41],
  [7.46, 62.59],
] as const;
/** The screen is drawn at this size, then mapped onto the photo's screen. */
const VW = 180;
const VH = 440;

/** A CSS matrix3d that maps a VW x VH box onto the quad (in px), grown a touch so the phone's own
 * bezel, which sits over it, hides the edges. */
function toQuad(q: number[][]) {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4;
  const cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q.map(([x, y]) => [
    cx + (x - cx) * 1.06,
    cy + (y - cy) * 1.04,
  ]);
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / det;
  const h = (dx1 * dy3 - dx3 * dy1) / det;
  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  return `matrix3d(${[
    a / VW,
    d / VW,
    0,
    g / VW,
    b / VH,
    e / VH,
    0,
    h / VH,
    0,
    0,
    1,
    0,
    x0,
    y0,
    0,
    1,
  ]
    .map((n) => +n.toFixed(6))
    .join(",")})`;
}

export function Cta({ appUrl, card }: { appUrl: string; card: DisguisedCard }) {
  const ref = useRef<HTMLElement>(null);
  const figRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  // He runs in once the section comes into view.
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const fig = figRef.current;
    const screen = screenRef.current;
    if (!fig || !screen) return;
    const fit = () => {
      const { width, height } = fig.getBoundingClientRect();
      screen.style.transform = toQuad(
        SCREEN.map(([x, y]) => [(x / 100) * width, (y / 100) * height]),
      );
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(fig);
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        setInView(true);
        io.disconnect();
      },
      { threshold: 0.35 },
    );
    if (ref.current) io.observe(ref.current);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, []);

  return (
    <section
      ref={ref}
      className={styles.cta}
      aria-labelledby="cta-title"
      data-in={inView || undefined}
    >
      <div className={styles.copy}>
        <h2 id="cta-title">Ready to spot your first rug?</h2>
        <p>
          Practice is free and needs no wallet. Quick and Battle Royale run on Solana devnet, so no
          real money is at stake.
        </p>
        <div className={hero.buttons}>
          <a className={hero.primary} href={appUrl}>
            <span>Play Beagly</span>
            <i>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M7 17 17 7M7 7h10v10" />
              </svg>
            </i>
          </a>
          <a className={hero.secondary} href="#how-it-works">
            How a round works
          </a>
        </div>
      </div>

      <div className={styles.runner} aria-hidden="true">
        <div ref={figRef} className={styles.figure}>
          {/* The game on his phone: the example card swiped RUG, then RUN, over and over. */}
          <div ref={screenRef} className={styles.screen} style={{ width: VW, height: VH }}>
            <span className={styles.mode}>Quick</span>
            <div className={styles.card}>
              <strong>{card.alias}</strong>
              <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
                <polyline points={line(card.features.chart)} />
              </svg>
              <i className={styles.rugStamp}>RUG</i>
              <i className={styles.runStamp}>RUN</i>
            </div>
            <div className={styles.buttons}>
              <span className={styles.rug}>RUG</span>
              <span className={styles.run}>RUN</span>
            </div>
          </div>
          {/* biome-ignore lint/performance/noImgElement: a fixed cut-out with srcset; next/image adds nothing here */}
          <img
            className={styles.img}
            src="/cta/beagly-run.webp"
            srcSet="/cta/beagly-run-sm.webp 640w, /cta/beagly-run.webp 1100w"
            sizes="(max-width: 899px) 80vw, 44vw"
            width={1100}
            height={1311}
            alt=""
            loading="lazy"
          />
        </div>
      </div>
    </section>
  );
}
