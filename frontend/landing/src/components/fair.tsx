"use client";

import { useEffect, useRef, useState } from "react";
import type { EXAMPLE_CARD, EXAMPLE_REVEAL } from "@/content/example-reveal";
import { Attribution } from "./attribution";
import styles from "./fair.module.css";

// Why it's fair. The idea of hellonear's "Every payment asks you first": one pinned stage where
// scrolling pans a row sideways, the text column, then a scene that grows to the whole screen. Told
// our way: in the scene Beagly guards the sealed game card, which flips to its answer as you pass;
// further along, "Check it yourself" climbs the proof from the card to the lock on Solana. The
// hashes are recomputed in the visitor's browser (Web Crypto), so the lock only closes on a real match.

type Card = typeof EXAMPLE_CARD;
type Reveal = typeof EXAMPLE_REVEAL;

const EXPLORER = "https://explorer.solana.com";
const short = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;
const hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const bytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => Number.parseInt(x, 16));
const sha = async (...parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  return hex(await crypto.subtle.digest("SHA-256", all));
};
const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};

// Same layout as packages/shared/src/hash.ts (leafHash, nodeHash, rootFromProof).
async function check(r: Reveal) {
  const p = r.proof;
  const leaf = await sha(
    new Uint8Array([0]),
    new TextEncoder().encode("beagly:leaf:v1"),
    u32(r.setId),
    u32(r.leafIndex),
    new Uint8Array([r.outcome === "RUG" ? 1 : 0]),
    bytes(p.metaHash),
    bytes(p.salt),
  );
  const steps: string[] = [];
  let cur = leaf;
  for (const [k, sib] of p.path.entries()) {
    cur =
      ((r.leafIndex >>> k) & 1) === 0
        ? await sha(new Uint8Array([1]), bytes(cur), bytes(sib))
        : await sha(new Uint8Array([1]), bytes(sib), bytes(cur));
    steps.push(cur);
  }
  return { leaf, steps, match: cur === p.root };
}

/** Closing prices as an SVG polyline in a 100 x 40 box (as on the card in the app). */
const line = (cs: number[]) => {
  const min = Math.min(...cs);
  const max = Math.max(...cs);
  const last = cs.length - 1 || 1;
  return cs
    .map(
      (c, i) =>
        `${((i / last) * 100).toFixed(2)},${(38 - ((c - min) / (max - min || 1)) * 34).toFixed(2)}`,
    )
    .join(" ");
};
const pct = (x: number | null) =>
  x === null ? "unknown" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)}%`;

export function Fair({ card, reveal }: { card: Card; reveal: Reveal }) {
  const trackRef = useRef<HTMLElement>(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof check>> | null>(null);
  const proof = reveal.proof;
  const f = card.features;

  useEffect(() => {
    check(reveal).then(setResult, () => setResult(null));
  }, [reveal]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      track.style.setProperty("--p", "1");
      track.style.setProperty("--q", "1");
      return;
    }
    // The animation follows the scroll position with a short glide, so it stays smooth however
    // the page is moved (wheel, trackpad, keys, scrollbar), not only with the wheel smoothing.
    const EASE = 0.14;
    let frame = 0;
    let last = 0;
    let p = -1;
    let q = -1;
    const targets = () => {
      const r = track.getBoundingClientRect();
      return {
        // The last screen of the pin holds the final frame while the demo's papers fly in over it.
        p: Math.max(0, Math.min(1, -r.top / Math.max(1, r.height - 2 * innerHeight))),
        // 0 while the section's top is at the bottom of the screen, 1 once it reaches the top.
        q: Math.max(0, Math.min(1, 1 - r.top / innerHeight)),
      };
    };
    const paint = () => {
      track.style.setProperty("--p", p.toFixed(4));
      track.style.setProperty("--q", q.toFixed(4));
      // The links only take clicks once they are on screen.
      track.toggleAttribute("data-done", p > 0.85);
    };
    const step = (now: number) => {
      const t = targets();
      const k = 1 - (1 - EASE) ** (Math.min(now - last || 16.7, 64) / 16.7);
      last = now;
      p += (t.p - p) * k;
      q += (t.q - q) * k;
      const done = Math.abs(t.p - p) < 0.0005 && Math.abs(t.q - q) < 0.0005;
      if (done) ({ p, q } = t);
      paint();
      frame = done ? 0 : requestAnimationFrame(step);
    };
    const onScroll = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    ({ p, q } = targets());
    paint();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
    };
  }, []);

  const rows = result ? [result.leaf, ...result.steps] : [];
  const matched = result?.match === true;

  return (
    <section id="fair" ref={trackRef} className={styles.track} aria-labelledby="fair-title">
      <div className={styles.stage}>
        <div className={styles.copy}>
          <h2 id="fair-title">
            Every answer
            <br />
            is locked
            <br />
            before you
            <br />
            swipe.
          </h2>
          <p className={styles.lead}>
            Beagly seals every answer on Solana before the card reaches you. Nobody can change it
            after, not even us.
          </p>
          <ul className={styles.points}>
            <li>
              <Icon d="M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z" />
              Answers are locked on Solana before any card is dealt.
            </li>
            <li>
              <Icon d="M4 4h16v16H4zM9 9h.01M15 15h.01M15 9h.01M9 15h.01" />
              Solana draws the cards, not the team.
            </li>
            <li>
              <Icon d="M5 12l5 5L20 7" />A reveal that doesn't match the lock is rejected.
            </li>
          </ul>
        </div>

        <div className={styles.visual}>
          <div className={styles.scene}>
            <div className={styles.bg} aria-hidden="true" />

            {/* The sealed card on the wall beside Beagly; it flips to its answer as you pass. */}
            <div className={styles.sceneTop} aria-hidden="true">
              <div className={styles.cardWrap}>
                <div className={styles.card}>
                  <div className={`${styles.face} ${styles.front}`}>
                    <header>
                      <strong>{card.alias}</strong>
                      <span className={styles.chip}>{f.venue}</span>
                    </header>
                    <svg
                      viewBox="0 0 100 40"
                      preserveAspectRatio="none"
                      className={styles.chart}
                      aria-hidden="true"
                    >
                      <polyline points={line(f.chart.map((x) => x.c))} />
                    </svg>
                    <dl>
                      <dt>Price over day 1</dt>
                      <dd>{pct(f.price.price_change_pct)}</dd>
                      <dt>From day-1 high</dt>
                      <dd>{pct(f.price.drawdown_from_high_pct)}</dd>
                    </dl>
                    <p className={styles.sealed}>
                      <LockIcon closed /> Sealed on Solana
                    </p>
                  </div>
                  <div className={`${styles.face} ${styles.back}`}>
                    <p className={styles.backLabel}>Answer</p>
                    <p className={styles.outcome}>{reveal.outcome}</p>
                    <p className={styles.backMeta}>Locked before the card was dealt</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Further along the same picture, so it zooms with it. */}
            <div className={styles.check}>
              <h3>Check it yourself.</h3>
              <p className={styles.checkLead}>
                A real card, already played in Quick. Your browser just redid the math, the same way
                the Solana program does.
              </p>
              <div className={styles.cards}>
                <article className={styles.glass}>
                  <p className={styles.step}>
                    <span>1</span>The reveal
                  </p>
                  <div className={styles.inner}>
                    <p className={styles.answer}>
                      Answer <strong>{reveal.outcome}</strong>
                    </p>
                    <p className={styles.muted}>
                      Card set {reveal.setId}, card {reveal.leafIndex}, rule {reveal.ruleVersion}
                    </p>
                  </div>
                  <div className={styles.inner}>
                    <p className={styles.muted}>Card hash, from the answer and its salt</p>
                    <code>{short(proof.leafHash)}</code>
                  </div>
                </article>
                <article className={styles.glass} data-matched={matched || undefined}>
                  <p className={styles.step}>
                    <span>2</span>Matches the lock
                  </p>
                  <div className={`${styles.inner} ${styles.lock}`}>
                    <LockIcon />
                    <div>
                      {/* Turns once the climb reaches the lock, and only on a real match. */}
                      <p className={styles.lockTitle}>
                        <span>Root on Solana</span>
                        {matched && <span>Matches the root on Solana</span>}
                      </p>
                      <code>{short(proof.root)}</code>
                    </div>
                  </div>
                  <div className={styles.inner}>
                    <ol className={styles.chain}>
                      {rows.map((h, i) => (
                        <li key={h} style={{ "--i": i } as React.CSSProperties}>
                          <span>{i === 0 ? "card" : `step ${i}`}</span>
                          <code>{short(h)}</code>
                        </li>
                      ))}
                    </ol>
                  </div>
                  <p className={styles.links}>
                    <a
                      href={`${EXPLORER}/tx/${proof.publishTx}?cluster=devnet`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Publish transaction
                    </a>
                    <a
                      href={`${EXPLORER}/address/${proof.cardSetAddress}?cluster=devnet`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Card set account
                    </a>
                  </p>
                </article>
              </div>
            </div>
          </div>
        </div>
        <Attribution className={styles.attribution} />
      </div>
    </section>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.icon}>
      <path d={d} />
    </svg>
  );
}

/** A padlock; open, its shackle lifts. */
function LockIcon({ closed }: { closed?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={styles.lockIcon}
      data-closed={closed || undefined}
    >
      <path className={styles.shackle} d="M7.5 11V8a4.5 4.5 0 0 1 9 0v3" />
      <rect x="5" y="11" width="14" height="10" rx="2.5" />
    </svg>
  );
}
