"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import styles from "./demo.module.css";

// The demo. Built like the clouds after hellonear's "Every payment asks you first", told as a
// detective's case: case files, polaroids, evidence bags, paw-print trails and red string rise up the screen over the last
// frame of "Why it's fair", and as they clear a cork board comes up with the demo video pinned in
// the middle.

/** YouTube id of the demo video (a stand-in until our own demo is recorded). Empty: the frame says it is coming. */
const VIDEO_ID = "QzPnnn7laRY";

/** The papers that rise past the screen, like hellonear's clouds: left-right offset (vw), width
 * (vw), when each one crosses (--a to --b, of --t) and a tilt. The front ones are the widest and
 * cross fastest. */
const LAYERS: { img: string; x: number; w: number; a: number; b: number; r?: number }[] = [
  { img: "benang", x: 0, w: 110, a: 0, b: 0.56 },
  { img: "map", x: -24, w: 60, a: 0.02, b: 0.5, r: -8 },
  { img: "bukti", x: 25, w: 56, a: 0.05, b: 0.52, r: 6 },
  { img: "jejak", x: 20, w: 50, a: 0.1, b: 0.56, r: 14 },
  { img: "bukti", x: -20, w: 50, a: 0.12, b: 0.58, r: -16 },
  { img: "depan", x: 0, w: 125, a: 0.08, b: 0.46 },
];

/** What the video shows, in the order a round goes. */
const STEPS = [
  ["See the card", "A real Solana token at 24 hours old, its name hidden."],
  ["Swipe RUG or RUN", "Your call on how its first week went."],
  ["Get the reveal", "The chart plays out and names the clue you missed."],
] as const;

export function Demo() {
  const trackRef = useRef<HTMLElement>(null);
  // The muted player loads once the board is coming up (or, without the flight, near the screen).
  const [near, setNear] = useState(false);
  // Scroll progress (--t), with the same short glide as Why it's fair.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    if (matchMedia("(max-width: 899px), (prefers-reduced-motion: reduce)").matches) {
      track.style.setProperty("--t", "1");
      const io = new IntersectionObserver(
        ([e]) => {
          if (!e.isIntersecting) return;
          setNear(true);
          io.disconnect();
        },
        { rootMargin: "300px 0px" },
      );
      io.observe(track);
      return () => io.disconnect();
    }
    const EASE = 0.14;
    let frame = 0;
    let last = 0;
    let t = -1;
    const target = () => {
      const r = track.getBoundingClientRect();
      return Math.max(0, Math.min(1, -r.top / Math.max(1, r.height - innerHeight)));
    };
    const paint = () => {
      track.style.setProperty("--t", t.toFixed(4));
      // The video only takes clicks once it is on screen.
      track.toggleAttribute("data-on", t > 0.4);
      if (t > 0.45) setNear(true);
    };
    const step = (now: number) => {
      const goal = target();
      const k = 1 - (1 - EASE) ** (Math.min(now - last || 16.7, 64) / 16.7);
      last = now;
      t += (goal - t) * k;
      const done = Math.abs(goal - t) < 0.0005;
      if (done) t = goal;
      paint();
      frame = done ? 0 : requestAnimationFrame(step);
    };
    const onScroll = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    t = target();
    paint();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <section ref={trackRef} id="demo" aria-labelledby="demo-title" className={styles.track}>
      <div className={styles.stage}>
        <div className={styles.cork} aria-hidden="true" />
        <div className={styles.shade} aria-hidden="true" />
        <div className={styles.fly} aria-hidden="true">
          {LAYERS.map((l, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
              key={i}
              className={`${styles.layer} ${styles[l.img]}`}
              style={
                {
                  "--x": `${l.x}vw`,
                  "--w": `${l.w}vw`,
                  "--a": l.a,
                  "--b": l.b,
                  "--r": `${l.r ?? 0}deg`,
                } as CSSProperties
              }
            />
          ))}
        </div>

        <div className={styles.board}>
          <h2 id="demo-title" className={styles.title}>
            Watch a round.
          </h2>

          <div className={styles.frame}>
            <Video near={near} />
          </div>

          <ol className={styles.steps}>
            {STEPS.map(([title, text], i) => (
              <li key={title}>
                <span>{i + 1}</span>
                <div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/** Like hellonear's demo: the video plays muted on a loop and the "Watch with sound" pill fills as
 * it plays; the pill starts it over full screen, with sound and the player's controls. With reduced
 * motion nothing plays until the click. */
function Video({ near }: { near: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [sound, setSound] = useState(false);
  const [still, setStill] = useState(false);
  useEffect(() => setStill(matchMedia("(prefers-reduced-motion: reduce)").matches), []);

  // Playback progress from the YouTube player's own messages (its iframe API, no script to load).
  useEffect(() => {
    let duration = 0;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow || typeof e.data !== "string") return;
      try {
        const info = JSON.parse(e.data)?.info;
        if (typeof info?.duration === "number" && info.duration > 0) duration = info.duration;
        if (typeof info?.currentTime === "number" && duration)
          pillRef.current?.style.setProperty("--pp", `${(info.currentTime / duration) * 100}%`);
      } catch {}
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, []);

  if (!VIDEO_ID) {
    return (
      <div className={styles.video}>
        <p className={styles.soon}>Demo video coming soon.</p>
      </div>
    );
  }
  const base = `https://www.youtube-nocookie.com/embed/${VIDEO_ID}?playsinline=1&rel=0&autoplay=1`;
  const src = sound
    ? `${base}&controls=1`
    : `${base}&mute=1&loop=1&playlist=${VIDEO_ID}&controls=0&disablekb=1&enablejsapi=1&origin=${
        typeof location === "undefined" ? "" : location.origin
      }`;
  const listen = () =>
    frameRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
      "*",
    );
  const watch = () => {
    setSound(true);
    // Full screen, as on hellonear; where a page cannot go full screen (iPhone) it plays in place.
    boxRef.current?.requestFullscreen?.().catch(() => {});
  };
  return (
    <div ref={boxRef} className={styles.video}>
      {/* biome-ignore lint/performance/noImgElement: a remote YouTube thumbnail, shown until the player is up */}
      <img src={`https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`} alt="" loading="lazy" />
      {(sound || (near && !still)) && (
        <iframe
          ref={frameRef}
          key={src}
          src={src}
          title="Beagly demo"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          tabIndex={sound ? 0 : -1}
          data-muted={sound ? undefined : ""}
          onLoad={sound ? undefined : listen}
        />
      )}
      {!sound && (
        <button type="button" className={styles.sound} onClick={watch}>
          <span ref={pillRef} className={styles.pill}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M8 5.5v13l10.5-6.5z" />
            </svg>
            Watch with sound
          </span>
        </button>
      )}
    </div>
  );
}
