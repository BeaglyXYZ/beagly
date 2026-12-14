"use client";

import { useEffect, useState } from "react";
import { onModelLoad } from "@/lib/model-load";
import styles from "./loader.module.css";

// The loading screen, like hellonear's: the logo builds itself over a thin progress line (the head
// rises, the ears pop up, the cap drops on, the magnifier swings in, the eyes blink), then the
// screen fades into the page once it has loaded, and on large screens once the 3D Beagly in the hero
// has too (the line follows: the page is the first half, the model's download the second). It is in the server HTML, so it shows before any
// script runs; without scripts it fades out on its own (CSS).

/** The logo (public/logo.svg), split into parts that move on their own. Drawn twice: once with a
 * thick white stroke (the sticker outline), once plain on top. */
function Parts() {
  const ear = (
    <>
      <path
        d="M40 236 C30 170 44 90 72 40 C80 30 92 32 100 40 C128 72 150 104 164 140 Z"
        fill="#1f1c1c"
      />
      <path d="M64 196 C60 150 70 100 86 70 C108 96 126 122 138 150 Z" fill="#b07650" />
    </>
  );
  return (
    <>
      <g className={`${styles.part} ${styles.earL}`}>{ear}</g>
      <g className={`${styles.part} ${styles.earR}`}>
        <g transform="translate(450 0) scale(-1 1)">{ear}</g>
      </g>
      <g className={`${styles.part} ${styles.face}`}>
        <path
          d="M42 280 L408 280 C408 320 404 350 402 376 C398 456 330 528 225 528 C120 528 52 456 48 376 C46 350 42 320 42 280 Z"
          fill="#1f1c1c"
        />
        <path
          d="M50 396 C78 374 130 372 162 392 C182 404 200 424 225 426 C250 424 268 404 288 392 C320 372 372 374 400 396 C394 466 326 528 225 528 C124 528 56 466 50 396 Z"
          fill="#a8714d"
        />
        <ellipse cx="225" cy="478" rx="92" ry="40" fill="#bb8660" opacity=".55" />
      </g>
      <g className={`${styles.part} ${styles.cap}`}>
        <path
          d="M34 272 C6 206 52 118 225 112 C398 118 444 206 416 272 C350 252 100 252 34 272 Z"
          fill="#151414"
        />
        <path
          d="M80 176 C116 142 168 128 212 126"
          stroke="#2b2929"
          strokeWidth="14"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M26 258 C110 226 340 226 424 258 C436 288 418 308 394 304 C340 294 300 312 225 314 C150 312 110 294 56 304 C32 308 14 288 26 258 Z"
          fill="#151414"
        />
        <path
          d="M50 256 C140 232 310 232 400 256"
          stroke="#3a3737"
          strokeWidth="7"
          fill="none"
          strokeLinecap="round"
        />
        <ellipse cx="222" cy="120" rx="22" ry="10" fill="#2b2929" />
      </g>
      <g className={`${styles.part} ${styles.eye}`}>
        <circle cx="148" cy="350" r="34" fill="#fff" />
        <circle cx="156" cy="352" r="28" fill="#121010" />
        <circle cx="165" cy="342" r="7.5" fill="#fff" />
        <circle cx="148" cy="361" r="3" fill="#fff" opacity=".7" />
      </g>
      <g className={`${styles.part} ${styles.face}`}>
        <ellipse cx="106" cy="402" rx="23" ry="12" fill="#f0a5b0" />
        <ellipse cx="344" cy="402" rx="23" ry="12" fill="#f0a5b0" />
        <path
          d="M192 394 C192 374 258 374 258 394 C258 418 238 430 225 430 C212 430 192 418 192 394 Z"
          fill="#121010"
        />
        <ellipse cx="211" cy="388" rx="12" ry="6" fill="#fff" opacity=".4" />
        <path
          d="M186 456 Q205 472 225 456 Q245 472 264 456"
          stroke="#121010"
          strokeWidth="7"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g className={`${styles.part} ${styles.glass}`}>
        <line
          x1="350"
          y1="398"
          x2="414"
          y2="462"
          stroke="#7a4f2c"
          strokeWidth="30"
          strokeLinecap="round"
        />
        <line
          x1="350"
          y1="398"
          x2="414"
          y2="462"
          stroke="#a46a3c"
          strokeWidth="18"
          strokeLinecap="round"
        />
        <circle cx="302" cy="350" r="62" fill="#dfeaf3" />
        <circle cx="302" cy="350" r="44" fill="#fff" />
        <g className={`${styles.part} ${styles.eye}`}>
          <circle cx="292" cy="353" r="37" fill="#121010" />
          <circle cx="304" cy="340" r="10" fill="#fff" />
          <circle cx="282" cy="366" r="4" fill="#fff" opacity=".7" />
        </g>
        <path
          d="M262 324 A48 48 0 0 1 288 304"
          stroke="#fff"
          strokeWidth="9"
          fill="none"
          strokeLinecap="round"
          opacity=".85"
        />
        <circle cx="302" cy="350" r="62" fill="none" stroke="#ffb547" strokeWidth="16" />
      </g>
    </>
  );
}

/** The logo over the line: the sticker outline first, the logo on top. */
function Mark() {
  return (
    <div className={styles.mark}>
      <svg viewBox="-6 6 502 552" className={styles.logo}>
        <title>Beagly</title>
        <g stroke="#ffffff" strokeWidth="30" strokeLinejoin="round" fill="#ffffff">
          <Parts />
        </g>
        <Parts />
      </svg>
    </div>
  );
}

/** Shown at least this long (ms from the start of the page load), so the logo finishes building. */
const MIN = 1500;
/** Gone after this long whatever is still loading (ms after the page's script starts). */
const MAX = 8000;
/** Phones get a still Beagly, not the 3D one (the same query as HeroStage). */
const PHONE = "(max-width: 759px)";

export function Loader() {
  // How far along: the page itself is the first half, the 3D Beagly's download the second (on a
  // phone, there is no 3D Beagly: the page is all of it).
  const [progress, setProgress] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const [gone, setGone] = useState(false);
  // Links to a section on the page: the screen shows again while the page jumps there. `nav`
  // counts the jumps (a new key restarts the animations); `navOut` fades it out.
  const [nav, setNav] = useState(0);
  const [navOut, setNavOut] = useState(false);

  useEffect(() => {
    const phone = matchMedia(PHONE).matches;
    let loaded = document.readyState === "complete";
    let model = 0;
    let modelDone = phone;
    let timer = 0;
    const update = () => {
      setProgress(loaded ? (phone ? 1 : 0.5 + 0.5 * model) : 0.3);
      if (!loaded || !modelDone) return;
      clearTimeout(timer);
      // Wait out the rest of the build, then fill the line and fade.
      timer = window.setTimeout(() => setDone(true), Math.max(0, MIN - performance.now()));
    };
    const onLoad = () => {
      loaded = true;
      update();
    };
    if (!loaded) addEventListener("load", onLoad, { once: true });
    const stop = phone
      ? () => {}
      : onModelLoad((p, isDone) => {
          model = p;
          modelDone = isDone;
          update();
        });
    update();
    const cap = window.setTimeout(() => setDone(true), MAX);
    return () => {
      stop();
      removeEventListener("load", onLoad);
      clearTimeout(timer);
      clearTimeout(cap);
    };
  }, []);

  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setGone(true), 1000);
    return () => clearTimeout(t);
  }, [done]);

  useEffect(() => {
    if (!gone) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let timers: number[] = [];
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const link = (e.target as Element | null)?.closest?.('a[href^="#"]');
      const id = link?.getAttribute("href")?.slice(1);
      const section = id ? document.getElementById(id) : null;
      // Reduced motion: the browser's own jump, no screen.
      if (!section || reduce.matches) return;
      e.preventDefault();
      for (const t of timers) clearTimeout(t);
      setNavOut(false);
      setNav((n) => n + 1);
      timers = [
        // Once the screen covers the page: jump there (the scroll effects catch up behind it).
        window.setTimeout(() => {
          scrollTo({ top: section.getBoundingClientRect().top + scrollY, behavior: "instant" });
          history.pushState(null, "", `#${id}`);
        }, 280),
        window.setTimeout(() => setNavOut(true), 1100),
        window.setTimeout(() => setNav(0), 1600),
      ];
    };
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("click", onClick);
      for (const t of timers) clearTimeout(t);
    };
  }, [gone]);

  if (gone && !nav) return null;
  if (gone)
    return (
      <div
        key={nav}
        className={styles.loader}
        data-nav=""
        data-done={navOut || undefined}
        aria-hidden="true"
      >
        <Mark />
        <div className={styles.line}>
          <span />
        </div>
      </div>
    );
  return (
    <div className={styles.loader} data-done={done || undefined} aria-hidden="true">
      <Mark />
      <div className={styles.line}>
        <span
          style={
            progress === null
              ? undefined
              : { animation: "none", transform: `scaleX(${done ? 1 : progress})` }
          }
        />
      </div>
    </div>
  );
}
