"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./modes.module.css";

// Beagly poses from AI Studio (transparent): `idle` at rest, `action` on hover, or on phones for the
// card in the middle of the carousel. Each mode has its own room behind (bg-<mode>.webp).
const MODES = [
  {
    key: "practice",
    name: "Practice",
    tag: "Free, no wallet",
    text: "Swipe real cards for free. Every answer can be checked against the one locked on Solana.",
    facts: ["No wallet, no deposit", "Reveal and clue after every card"],
    idle: "/modes/idle.webp",
    action: "/modes/practice.webp",
  },
  {
    key: "quick",
    name: "Quick",
    tag: "Devnet tUSDC",
    text: "Predict RUG or RUN against the house with devnet tUSDC. Each card is settled on Solana right after your swipe.",
    facts: ["Fixed stake per card", "Scroll past a card to skip it, at no cost"],
    idle: "/modes/idle.webp",
    action: "/modes/quick.webp",
  },
  {
    key: "royale",
    name: "Battle Royale",
    tag: "2 to 16 players",
    text: "Join a room and swipe the same cards as everyone else. A wrong call knocks you out, until one player is left.",
    facts: ["Miss the timer and it counts as wrong", "Public rooms, or private with a code"],
    idle: "/modes/idle.webp",
    action: "/modes/royale.webp",
  },
] as const;

export function Modes() {
  const listRef = useRef<HTMLUListElement>(null);
  const [shown, setShown] = useState(0);

  // Phones: which card the carousel shows, for the dots under it.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const onScroll = () => {
      const i = Math.round(
        (list.scrollLeft / Math.max(1, list.scrollWidth - list.clientWidth)) * (MODES.length - 1),
      );
      setShown(Math.max(0, Math.min(MODES.length - 1, i)));
    };
    list.addEventListener("scroll", onScroll, { passive: true });
    return () => list.removeEventListener("scroll", onScroll);
  }, []);

  const show = (i: number) => {
    const list = listRef.current;
    const card = list?.children[i] as HTMLElement | undefined;
    if (!list || !card) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo({
      left: card.offsetLeft - (list.clientWidth - card.offsetWidth) / 2,
      behavior: reduce ? "auto" : "smooth",
    });
  };

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const cards = [...(listRef.current?.querySelectorAll<HTMLElement>(":scope > li") ?? [])];
    let frame = 0;
    // --p: -1 when a card enters at the bottom of the screen, 0 in the middle, 1 as it leaves at the top.
    const update = () => {
      frame = 0;
      const vh = innerHeight;
      for (const card of cards) {
        const r = card.getBoundingClientRect();
        const p = Math.max(
          -1,
          Math.min(1, (vh / 2 - (r.top + r.height / 2)) / (vh / 2 + r.height / 2)),
        );
        card.style.setProperty("--p", p.toFixed(4));
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    // Mouse tilt on the scene under the pointer.
    const onMove = (e: PointerEvent) => {
      const card = e.currentTarget as HTMLElement;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
      card.style.setProperty("--my", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
    };
    const onLeave = (e: PointerEvent) => {
      const card = e.currentTarget as HTMLElement;
      card.style.setProperty("--mx", "0");
      card.style.setProperty("--my", "0");
    };
    for (const card of cards) {
      card.addEventListener("pointermove", onMove);
      card.addEventListener("pointerleave", onLeave);
    }
    // Phones have no hover: the card centred in the carousel shows its action pose.
    const centred = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          (e.target as HTMLElement).toggleAttribute("data-active", e.intersectionRatio > 0.9);
      },
      { root: listRef.current, threshold: [0, 0.9] },
    );
    if (matchMedia("(hover: none)").matches) for (const card of cards) centred.observe(card);
    update();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      centred.disconnect();
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
      for (const card of cards) {
        card.removeEventListener("pointermove", onMove);
        card.removeEventListener("pointerleave", onLeave);
      }
    };
  }, []);

  return (
    <section id="modes" className={styles.modes} aria-labelledby="modes-title">
      {/* Beagly peeks over the top edge of the sheet: his body behind it, the paw on the edge in front. */}
      {/* biome-ignore lint/performance/noImgElement: static decorative layer */}
      <img
        className={`${styles.peek} ${styles.peekBack}`}
        src="/modes/peek.webp"
        alt=""
        aria-hidden="true"
      />
      {/* biome-ignore lint/performance/noImgElement: static decorative layer */}
      <img
        className={`${styles.peek} ${styles.peekFront}`}
        src="/modes/peek.webp"
        alt=""
        aria-hidden="true"
      />
      <div className={styles.sheet}>
        <div className={styles.inner}>
          <div className={styles.head}>
            <p className={styles.eyebrow}>Modes</p>
            <h2 id="modes-title">One prediction market, three ways to play.</h2>
            <p className={styles.lead}>
              Call RUG or RUN on real Solana tokens. Start free in Practice.
            </p>
          </div>

          <ul ref={listRef} className={styles.list}>
            {MODES.map((m) => (
              <li key={m.key} className={styles.mode} data-mode={m.key}>
                <div className={styles.scene} aria-hidden="true">
                  <div className={styles.bg} />
                  {/* biome-ignore lint/performance/noImgElement: static prototype layer */}
                  <img className={`${styles.beagly} ${styles.idle}`} src={m.idle} alt="" />
                  {/* biome-ignore lint/performance/noImgElement: static prototype layer */}
                  <img className={`${styles.beagly} ${styles.action}`} src={m.action} alt="" />
                </div>
                <div className={styles.body}>
                  <div className={styles.title}>
                    <h3>{m.name}</h3>
                    <span>{m.tag}</span>
                  </div>
                  <p>{m.text}</p>
                  <ul>
                    {m.facts.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ul>
          {/* Phones only: where you are in the carousel. */}
          <div className={styles.dots}>
            {MODES.map((m, i) => (
              <button
                key={m.key}
                type="button"
                aria-label={`Show ${m.name}`}
                aria-current={shown === i}
                onClick={() => show(i)}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
