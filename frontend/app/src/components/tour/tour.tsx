"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePageLayer } from "@/components/under-bar";
import { reducedMotion } from "@/lib/prefs";

/** Remembered after the tour ends (finished or skipped), so it shows once per browser. */
const KEY = "beagly:tour:practice:v1";

export const tourDone = () => window.localStorage.getItem(KEY) === "1";

/** Fired by the header's "How to play" while Practice is open. */
export const TOUR_EVENT = "beagly:tour:start";

/** Forget that the tour was seen, so Practice shows it again. */
export const replayTour = () => window.localStorage.removeItem(KEY);

/** The steps, each pointing at a `[data-tour]` element of the first card's slide (or the nav). */
const STEPS = [
  {
    target: "card",
    title: "Meet a token",
    text: "Each card is a real Solana token, 24 hours after it launched. Its name stays hidden until you make your call.",
  },
  {
    target: "chart",
    title: "Its first day",
    text: "The line is its price over those 24 hours. The dashed line is the launch price, the dot is where it ended.",
  },
  {
    target: "tabs",
    title: "Dig deeper",
    text: "More numbers sit in these tabs. Tap any number to see what it means and where it comes from.",
  },
  {
    target: "detective",
    title: "Ask the Detective",
    text: "Not sure? The Detective shows how often cards like this one turned out RUG. Odds, never the answer.",
  },
  {
    target: "calls",
    title: "Make your call",
    text: "RUG if you think it dies within a week, RUN if you think it survives. Swipe the card, or tap a button.",
  },
  {
    target: "hint",
    title: "Skip a card",
    text: "Scroll down to skip a card. A skipped card never comes back.",
  },
  {
    target: "nav",
    title: "More ways to play",
    text: "Practice is free. Quick and Battle Royale use test tUSDC on Solana devnet.",
  },
  {
    target: "connect",
    title: "Connect your wallet",
    text: "Connect a Solana wallet to play Quick and Battle Royale and to keep your score on the leaderboard. Practice works without one.",
  },
] as const;

/** Steps that light something outside the card's slide (searched in the whole page). */
const PAGE_WIDE = new Set<string>(["nav", "connect"]);

/**
 * True when a wallet is connected in this browser: the wallet plugin keeps the last connection
 * under this key (`lib/solana/wallet-client.ts`) and removes it on disconnect. Practice does not
 * load the wallet provider, so the tour reads the key instead.
 */
const walletConnected = () => {
  try {
    return !!window.localStorage.getItem("beagly:wallet");
  } catch {
    return false;
  }
};

/**
 * True when the app screen is a real box (the phone frame on a wide screen). On a phone it is
 * `display: contents`, has no box, and the overlay is fixed to the viewport instead.
 */
const inFrame = (host: HTMLElement) => host !== document.body && host.offsetWidth > 0;

/** The Practice slide that fills the feed right now (the tour explains that card). */
function slideOnScreen(): Element | null {
  const feed = document.querySelector('[aria-label="Practice cards"]');
  if (!feed) return null;
  const top = feed.getBoundingClientRect().top;
  let best: Element | null = null;
  let gap = Number.POSITIVE_INFINITY;
  for (const el of feed.querySelectorAll(":scope > [data-index]")) {
    const d = Math.abs(el.getBoundingClientRect().top - top);
    if (d < gap) {
      gap = d;
      best = el;
    }
  }
  return best;
}

/** Space kept around a highlighted element, px. */
const PAD = 8;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

/**
 * A first-visit tour of Practice: the screen dims, one part at a time is lit through a cut-out,
 * and a note from Beagly says what it is. Next moves the light with GSAP; Skip or the last step
 * ends it for good. Portalled to the app screen (the phone frame on wide screens) and blocks
 * the game under it while open.
 */
export function PracticeTour({
  onEnd,
  onConnect,
}: {
  onEnd: () => void;
  /** The last step's "Connect wallet": opens the wallet list over Practice. */
  onConnect: () => void;
}) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const layer = usePageLayer();
  const [step, setStep] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const scope = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  // Fixed when the tour opens: a connected wallet skips the "Connect your wallet" step.
  const [steps] = useState(() =>
    typeof window !== "undefined" && walletConnected()
      ? STEPS.filter((x) => x.target !== "connect")
      : STEPS,
  );

  useEffect(() => {
    setHost(document.querySelector<HTMLElement>("[data-app-screen]") ?? document.body);
  }, []);

  /** The step's element, in the host's own CSS pixels (the phone frame may be zoomed). */
  const measure = useCallback(() => {
    if (!host) return;
    const s = steps[step];
    if (!s) return;
    const scopeEl = PAGE_WIDE.has(s.target) ? document : slideOnScreen();
    const el = scopeEl?.querySelector<HTMLElement>(`[data-tour="${s.target}"]`);
    if (!el) return setBox(null);
    const framed = inFrame(host);
    const hostRect = framed
      ? host.getBoundingClientRect()
      : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const zoom = framed ? hostRect.width / host.offsetWidth || 1 : 1;
    // The nav is a full-width bar: light only its pill.
    const r = (s.target === "nav" ? (el.querySelector("ul") ?? el) : el).getBoundingClientRect();
    const radius =
      parseFloat(
        getComputedStyle(s.target === "nav" ? (el.querySelector("ul") ?? el) : el).borderRadius,
      ) || 16;
    setBox({
      x: (r.left - hostRect.left) / zoom - PAD,
      y: (r.top - hostRect.top) / zoom - PAD,
      w: r.width / zoom + PAD * 2,
      h: r.height / zoom + PAD * 2,
      r: Math.min(radius + PAD, 40),
    });
  }, [host, step, steps]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);

  const still = () => reducedMotion();

  // Move the light to the step's element; the note fades in beside it.
  useGSAP(
    () => {
      if (!box || !light.current || !note.current) return;
      const to = { x: box.x, y: box.y, width: box.w, height: box.h, borderRadius: box.r };
      if (first.current || still()) {
        gsap.set(light.current, to);
        if (first.current && !still()) {
          gsap.from(scope.current, { autoAlpha: 0, duration: 0.3 });
        }
        first.current = false;
      } else {
        gsap.to(light.current, { ...to, duration: 0.45, ease: "power3.out" });
      }
      if (!still())
        gsap.fromTo(
          note.current,
          { autoAlpha: 0, y: 8 },
          { autoAlpha: 1, y: 0, duration: 0.3, delay: 0.12, ease: "power2.out" },
        );
    },
    { scope, dependencies: [box] },
  );

  const end = () => {
    window.localStorage.setItem(KEY, "1");
    if (still() || !scope.current) return onEnd();
    gsap.to(scope.current, { autoAlpha: 0, duration: 0.25, onComplete: onEnd });
  };
  const last = step === steps.length - 1;
  const next = () => (last ? end() : setStep(step + 1));
  /** The last step's button: the tour ends and the wallet list opens over Practice. */
  const connect = () => {
    end();
    onConnect();
  };
  // Skip still ends with the wallet list when no wallet is connected yet (its ✕ closes it, so
  // Practice stays playable without one).
  const skip = () => (steps.some((x) => x.target === "connect") ? connect() : end());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") end();
      else if (e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!host) return null;
  const s = steps[step];
  // The note goes under the light when there is room, else above it.
  const hostH = inFrame(host) ? host.offsetHeight : window.innerHeight;
  const below = box ? box.y + box.h + 190 < hostH : true;

  return createPortal(
    <div
      ref={scope}
      role="dialog"
      aria-modal="true"
      aria-label="How to play"
      className={`${layer.className} z-[70]`}
      style={layer.style}
      // The game under the tour must not move while it is open.
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {/* The light: a cut-out whose huge shadow is the dimmed screen around it. */}
      <div
        ref={light}
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 shadow-[0_0_0_9999px_rgb(8_9_12/0.78)] ring-2 ring-accent/70"
      />
      {/* Clicks anywhere outside the note do nothing (no accidental swipe or tap). */}
      <div aria-hidden className="absolute inset-0" />

      {box && s && (
        <div
          ref={note}
          className="absolute inset-x-4 rounded-3xl border border-white/10 bg-surface p-4 shadow-[0_20px_48px_-12px_rgb(0_0_0/0.8)]"
          style={below ? { top: box.y + box.h + 12 } : { bottom: hostH + layer.under - box.y + 12 }}
        >
          <div className="flex items-start gap-3">
            {/* biome-ignore lint/performance/noImgElement: small static SVG */}
            <img src="/logo.svg" alt="" width={36} height={40} className="shrink-0" />
            <div className="min-w-0">
              <p className="font-semibold">{s.title}</p>
              <p className="mt-1 text-sm leading-snug text-white/70">{s.text}</p>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <div className="flex gap-1.5">
              <span className="sr-only">
                Step {step + 1} of {steps.length}
              </span>
              {steps.map((x, i) => (
                <span
                  key={x.target}
                  aria-hidden
                  className={`h-1.5 rounded-full transition-all duration-300 motion-reduce:transition-none ${
                    i === step ? "w-5 bg-accent" : "w-1.5 bg-white/20"
                  }`}
                />
              ))}
            </div>
            <div className="flex items-center gap-1">
              {/* Skip stays on the connect step: Practice needs no wallet. */}
              {(!last || s.target === "connect") && (
                <button
                  type="button"
                  onClick={skip}
                  className="h-9 rounded-full px-3 text-sm font-medium text-white/55 hover:text-white"
                >
                  Skip
                </button>
              )}
              <button
                type="button"
                onClick={last && s.target === "connect" ? connect : next}
                className="h-9 rounded-full bg-accent px-4 text-sm font-semibold text-ink transition-transform active:scale-95 motion-reduce:transition-none"
              >
                {!last ? "Next" : s.target === "connect" ? "Connect wallet" : "Start playing"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    layer.under ? document.body : host,
  );
}
