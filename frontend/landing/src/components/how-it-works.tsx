"use client";

import type { DisguisedCard, Reveal } from "@beagly/shared";
import { useEffect, useRef, useState } from "react";
import { Attribution } from "./attribution";
import styles from "./how-it-works.module.css";
import { Iphone } from "./iphone";
import { type CardStep, PhoneCard } from "./phone-card";

const STEPS = [
  {
    title: "Read the card",
    text: "A real Solana token, disguised. You see what anyone could see when its pool was 24 hours old.",
  },
  {
    title: "Swipe RUG or RUN",
    text: "Left if you think it rugs within a week, right if it survives. Practice is free, no wallet needed.",
  },
  {
    title: "See what happened",
    text: "The chart plays to day 7, the name is revealed, and Beagly shows the clue you missed.",
  },
] as const;

/**
 * How a round works, in one screen: the section is a scroll track and its stage stays pinned to the
 * viewport. Scrolling through the track walks the round: the step text and the phone screen change
 * together (read the card, swipe, see what happened). Everything is sized from the viewport height,
 * so nothing is cut off on short screens.
 */
export function HowItWorks({ card, reveal }: { card: DisguisedCard; reveal: Reveal }) {
  const [step, setStep] = useState<CardStep>(0);
  const trackRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const span = track.offsetHeight - innerHeight;
      const p =
        span > 0 ? Math.min(Math.max(-track.getBoundingClientRect().top / span, 0), 0.999) : 0;
      setStep(Math.floor(p * STEPS.length) as CardStep);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  // The step buttons scroll to the middle of that step's stretch of the track.
  const goTo = (i: number) => {
    const track = trackRef.current;
    if (!track) return;
    const span = track.offsetHeight - innerHeight;
    const top = track.getBoundingClientRect().top + scrollY;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    scrollTo({
      top: top + (span * (i + 0.5)) / STEPS.length,
      behavior: reduce ? "auto" : "smooth",
    });
  };

  return (
    <section ref={trackRef} id="how-it-works" className={styles.track} aria-labelledby="how-title">
      {/* Scroll stops (ScrollStops): the middle of each step's stretch of the track. */}
      {STEPS.map((s, i) => (
        <span
          key={s.title}
          data-stop
          className={styles.stop}
          style={{ top: `calc((100% - 100svh) * ${(i + 0.5) / STEPS.length})` }}
          aria-hidden="true"
        />
      ))}
      <div className={styles.stage}>
        <div className={styles.text}>
          <p className={styles.eyebrow}>How it works</p>
          <h2 id="how-title">One real token. One swipe. The truth in a week.</h2>

          <div className={styles.panel}>
            <div className={styles.progress} role="tablist" aria-label="Steps">
              {STEPS.map((s, i) => (
                <button
                  key={s.title}
                  type="button"
                  role="tab"
                  aria-selected={step === i}
                  data-done={i < step}
                  onClick={() => goTo(i)}
                >
                  <span>{i + 1}</span>
                  {s.title}
                </button>
              ))}
            </div>

            <ol className={styles.steps}>
              {STEPS.map((s, i) => (
                <li key={s.title} data-active={step === i} aria-hidden={step !== i}>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </li>
              ))}
            </ol>
            <p className={styles.note}>
              RUN means the token survived its first week, not that it is safe.
            </p>
          </div>
        </div>

        <div className={styles.phoneCol}>
          <div className={styles.phone}>
            {/* Beagly peeks from behind the phone: the full image sits behind it, and a copy clipped
                to his paw sits in front, so the paw grips the frame. */}
            {/* biome-ignore lint/performance/noImgElement: two stacked copies of one decorative image; next/image adds nothing here */}
            <img
              className={styles.peekBack}
              src="/how/beagly-peek.webp"
              alt=""
              width={928}
              height={1152}
              loading="lazy"
              decoding="async"
            />
            <div className={styles.device}>
              <Iphone>
                <PhoneCard card={card} reveal={reveal} step={step} />
              </Iphone>
            </div>
            {/* biome-ignore lint/performance/noImgElement: see above */}
            <img
              className={styles.peekPaw}
              src="/how/beagly-peek.webp"
              alt=""
              width={928}
              height={1152}
              loading="lazy"
              decoding="async"
            />
          </div>
          <Attribution className={styles.attribution} />
        </div>
      </div>
    </section>
  );
}
