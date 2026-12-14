"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./solana-loader.module.css";

// The landing's loading screen (frontend/landing/src/components/loader.tsx), for the waits on
// Solana: the logo builds itself (head, ears, cap, magnifier, blink), a thin amber line runs under
// it, and a line of text says what is happening. The logo parts are a copy of the landing's.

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

/**
 * Covers the app screen while something waits on Solana ("Settling on Solana…"). Portalled to the
 * app screen (the phone frame on wide screens), fades in and out. `label` says what is happening.
 */
export function SolanaLoader({ label }: { label: string }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHost(document.querySelector<HTMLElement>("[data-app-screen]") ?? document.body);
  }, []);
  if (!host) return null;
  return createPortal(
    <div className={styles.loader} role="status" aria-live="polite">
      <div className={styles.mark}>
        <svg viewBox="-6 6 502 552" className={styles.logo} aria-hidden="true">
          <g stroke="#ffffff" strokeWidth="30" strokeLinejoin="round" fill="#ffffff">
            <Parts />
          </g>
          <Parts />
        </svg>
      </div>
      <div className={styles.line}>
        <span />
      </div>
      <p className={styles.label}>{label}</p>
    </div>,
    host,
  );
}
