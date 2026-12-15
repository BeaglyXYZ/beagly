"use client";

import type { Side } from "@beagly/shared";
import gsap from "gsap";
import { ScrollToPlugin } from "gsap/ScrollToPlugin";
import { ArrowLeft, ArrowRight } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertDialog, AlertWhen } from "@/components/alert-dialog";
import { Attribution } from "@/components/attribution";
import { BottomSheet } from "@/components/bottom-sheet";
import { CardFront } from "@/components/card/card-front";
import { RevealView } from "@/components/reveal/reveal-view";
import { ShimmerButton } from "@/components/shimmer-button";
import { PracticeTour, TOUR_EVENT, tourDone } from "@/components/tour/tour";
import { Detective } from "./detective";
import { SwipeCard, type SwipeCardHandle } from "./swipe-card";
import { type Slot, usePracticeDeck } from "./use-practice-deck";
import { useReducedMotion } from "./use-reduced-motion";

// The wallet code loads only when the tour's "Connect wallet" is tapped: Practice needs none.
const ConnectSheet = dynamic(() => import("@/components/wallet/connect-sheet"), { ssr: false });

/**
 * The Practice feed (issue #31): one card per screen, scroll-snapped vertically like a short-video
 * feed. Swipe a card left for RUG or right for RUN (or use the buttons or the arrow keys); the
 * reveal then takes that card's place. Scrolling on without a call skips the card: it is marked
 * seen and never comes back. The next cards are loaded ahead so scrolling is instant.
 */
gsap.registerPlugin(ScrollToPlugin);

export function PracticeFeed() {
  const deck = usePracticeDeck();
  const { slots, active, show, exhausted, tailError, retry } = deck;
  const reduced = useReducedMotion();
  const scroller = useRef<HTMLDivElement>(null);
  const handles = useRef(new Map<number, SwipeCardHandle>());

  // First visit: the how-to-play tour, once the first card is on screen.
  const [tour, setTour] = useState(false);
  const [connect, setConnect] = useState(false);
  const closeConnect = useCallback(() => setConnect(false), []);
  const firstReady = slots[0]?.phase === "play";
  useEffect(() => {
    if (firstReady && !tourDone()) setTour(true);
  }, [firstReady]);

  // Which slide is on screen: the one that covers most of the feed. Re-observed when slides are
  // added (a slide keeps its element when its card is revealed).
  // biome-ignore lint/correctness/useExhaustiveDependencies: slots.length means new slide elements
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) show(Number((e.target as HTMLElement).dataset.index));
      },
      { root, threshold: 0.6 },
    );
    for (const el of root.querySelectorAll("[data-index]")) io.observe(el);
    return () => io.disconnect();
  }, [show, slots.length]);

  const register = useCallback((index: number, h: SwipeCardHandle | null) => {
    if (h) handles.current.set(index, h);
    else handles.current.delete(index);
  }, []);

  /**
   * Moves to a slide like TikTok: one glide of exactly one screen, fast at first, soft at the end. CSS snapping is paused
   * while GSAP drives the scroll (it would fight the tween), then put back.
   */
  const paging = useRef(false);
  const hasSlides = slots.length > 0;
  const goTo = useCallback(
    (index: number) => {
      const root = scroller.current;
      const el = root?.querySelector<HTMLElement>(`[data-index="${index}"]`);
      if (!root || !el) return;
      // Where the slide sits inside the scroller. offsetTop alone is measured from the nearest
      // positioned ancestor, not the scroller, so it overshoots (by the status bar in the phone
      // frame) and snapping then jumps back: measure from the first slide instead.
      const first = root.querySelector<HTMLElement>('[data-index="0"]');
      const y = el.offsetTop - (first?.offsetTop ?? 0);
      if (reduced) {
        root.scrollTop = y;
        return;
      }
      paging.current = true;
      root.style.scrollSnapType = "none";
      gsap.to(root, {
        scrollTo: { y, autoKill: false },
        // Starts moving at once and settles softly: a slow start reads as stuck.
        duration: 0.42,
        ease: "power3.out",
        overwrite: true,
        onComplete: () => {
          root.style.scrollSnapType = "";
          paging.current = false;
        },
      });
    },
    [reduced],
  );

  // "How to play" in the header: go to a card still in play (the tour points at its buttons),
  // then start the tour there.
  const slotsRef = useRef(slots);
  const activeRef = useRef(active);
  useEffect(() => {
    slotsRef.current = slots;
    activeRef.current = active;
  }, [slots, active]);
  useEffect(() => {
    const onReplay = () => {
      const list = slotsRef.current;
      const from = activeRef.current;
      let i = list.findIndex((x, k) => k >= from && x.phase === "play");
      if (i < 0) i = from;
      if (i !== from) goTo(i);
      setTimeout(() => setTour(true), i !== from ? 550 : 0);
    };
    window.addEventListener(TOUR_EVENT, onReplay);
    return () => window.removeEventListener(TOUR_EVENT, onReplay);
  }, [goTo]);

  // A mouse wheel or trackpad gesture moves exactly one card, up or down (touch keeps the native
  // snap, which already moves one card per swipe). Keys: ArrowDown/ArrowUp, PageDown/PageUp.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hasSlides means the scroller now exists
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const here = () => Math.round(root.scrollTop / Math.max(1, root.clientHeight));
    const last = () => root.querySelectorAll("[data-index]").length - 1;
    const step = (dir: 1 | -1) => {
      const next = Math.min(last(), Math.max(0, here() + dir));
      if (next !== here()) goTo(next);
    };
    // Tells a new gesture from the tail of the last one. A trackpad keeps sending wheel events
    // after the fingers lift (momentum), each a little smaller; a new swipe breaks that pattern
    // by getting bigger again, or by coming after a pause. Only a new gesture moves a card, so
    // momentum never skips a card and a quick second swipe is never swallowed.
    let lastT = 0;
    let recent: number[] = [];
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      e.preventDefault();
      const now = performance.now();
      const d = Math.abs(e.deltaY);
      const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
      const fresh = now - lastT > 180 || d > avg * 1.6 + 2;
      lastT = now;
      recent = [...recent.slice(-4), d];
      if (!fresh || paging.current || d < 2) return;
      step(e.deltaY > 0 ? 1 : -1);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")) return;
      if (document.querySelector("[aria-modal='true']")) return;
      if (e.key === "ArrowDown" || e.key === "PageDown") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowUp" || e.key === "PageUp") {
        e.preventDefault();
        step(-1);
      }
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      root.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, [goTo, hasSlides]);

  // Arrow keys call the card on screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")) return;
      if (document.querySelector("[aria-modal='true']")) return;
      if (slots[active]?.phase !== "play") return;
      e.preventDefault();
      handles.current.get(active)?.fling(e.key === "ArrowLeft" ? "RUG" : "RUN");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slots, active]);

  if (slots.length === 0) {
    if (exhausted) return <AllSeen className="flex-1" />;
    if (tailError) return <Failure message={tailError} onRetry={retry} className="flex-1" />;
    return <Skeleton className="h-full flex-1 px-4 pb-3" />;
  }

  const tailIndex = slots.length;

  return (
    <section
      ref={scroller}
      aria-label="Practice cards"
      className={`-mt-14 h-[calc(var(--app-h,100dvh)+var(--under-bar,0px))] -mb-[calc(5.5rem+env(safe-area-inset-bottom)+var(--under-bar,0px))] snap-y snap-mandatory overflow-x-hidden overscroll-y-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
        // The tour points at this card: the feed holds still until it ends.
        tour ? "overflow-y-hidden" : "overflow-y-auto"
      }`}
    >
      {slots.map((slot, i) => (
        <CardSlide
          key={slot.card.leafIndex}
          slot={slot}
          index={i}
          reduced={reduced}
          predict={deck.predict}
          onNext={() => goTo(i + 1)}
          register={register}
        />
      ))}
      {tour && <PracticeTour onEnd={() => setTour(false)} onConnect={() => setConnect(true)} />}
      {connect && <ConnectSheet onClose={closeConnect} />}
      <section
        data-index={tailIndex}
        className="flex h-full snap-start snap-always flex-col px-4 pt-15 pb-[calc(5.5rem+env(safe-area-inset-bottom)+var(--under-bar,0px))]"
      >
        {exhausted ? (
          <AllSeen className="flex-1" />
        ) : tailError ? (
          <Failure message={tailError} onRetry={retry} className="flex-1" />
        ) : (
          <Skeleton className="h-full" />
        )}
      </section>
    </section>
  );
}

function CardSlide({
  slot,
  index,
  reduced,
  predict,
  onNext,
  register,
}: {
  slot: Slot;
  index: number;
  reduced: boolean;
  predict: (card: Slot["card"], side: Side) => Promise<string | null>;
  onNext: () => void;
  register: (index: number, h: SwipeCardHandle | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const swipeRef = useRef<SwipeCardHandle | null>(null);
  const handle = useCallback(
    (h: SwipeCardHandle | null) => {
      swipeRef.current = h;
      register(index, h);
    },
    [index, register],
  );
  const { card, phase, result } = slot;

  // The answer opens in a sheet over the card, once, right after the call; the button under the
  // card opens it again. "Next card" closes it, then moves on.
  const revealed = phase === "revealed" && result ? result : null;
  const [sheet, setSheet] = useState(false);
  const opened = useRef(false);
  const thenNext = useRef(false);
  useEffect(() => {
    if (revealed && !opened.current) {
      opened.current = true;
      setSheet(true);
    }
  }, [revealed]);

  const swipe = async (side: Side) => {
    setError(null);
    const err = await predict(card, side);
    if (err) setError(err);
    return err === null;
  };
  const inPlay = phase === "play";

  return (
    <section
      data-index={index}
      data-swipe-scope
      aria-label={card.alias}
      className="relative flex h-full snap-start snap-always flex-col gap-2.5 short:gap-2 px-4 pt-15 pb-[calc(5.5rem+env(safe-area-inset-bottom)+var(--under-bar,0px))]"
    >
      <div className="relative flex flex-col">
        {phase === "calling" && (
          <p
            role="status"
            className="absolute inset-0 flex items-center justify-center text-white/60"
          >
            Checking the answer…
          </p>
        )}
        {/* Remounted once revealed, so the card that flew off is back in place. */}
        <SwipeCard
          key={revealed ? "revealed" : "play"}
          ref={handle}
          onSwipe={swipe}
          disabled={!inPlay}
          reducedMotion={reduced}
        >
          <CardFront card={card} />
          {inPlay && <Detective card={card} />}
        </SwipeCard>
        {phase === "skipped" && (
          // Covers the whole card, so the note never sits on top of its numbers.
          <div className="absolute inset-0 grid place-items-center rounded-3xl bg-background/55 backdrop-blur-[3px]">
            <div className="flex flex-col items-center gap-1 text-center">
              <span className="rounded-full border border-white/10 bg-surface px-3.5 py-1.5 text-sm font-semibold text-white/85">
                Skipped
              </span>
              <span className="text-xs text-white/55">This card won't come back.</span>
            </div>
          </div>
        )}
      </div>

      {/* Card at the top, the calls at the bottom by the tab bar; the middle may stay empty. */}
      <div className="min-h-0 flex-1" aria-hidden />

      {error && <AlertDialog message={error} onClose={() => setError(null)} />}

      {revealed && (
        <ShimmerButton tone="accent" onClick={() => setSheet(true)} className="h-11">
          See the answer
        </ShimmerButton>
      )}

      {revealed && sheet && (
        <BottomSheet
          title="The answer"
          peek="/detective/peek.webp"
          onClose={() => {
            setSheet(false);
            if (thenNext.current) {
              thenNext.current = false;
              onNext();
            }
          }}
        >
          {(close) => (
            <RevealView
              card={card}
              reveal={revealed.reveal}
              correct={revealed.correct}
              onNext={() => {
                thenNext.current = true;
                close();
              }}
              attribution={false}
            />
          )}
        </BottomSheet>
      )}

      {inPlay && (
        <>
          <div data-tour="calls" className="grid grid-cols-2 gap-3">
            <ShimmerButton
              tone="rug"
              onClick={() => swipeRef.current?.fling("RUG")}
              aria-label="Predict RUG"
              className="h-11 short:h-10"
            >
              RUG
            </ShimmerButton>
            <ShimmerButton
              tone="run"
              onClick={() => swipeRef.current?.fling("RUN")}
              aria-label="Predict RUN"
              className="h-11 short:h-10"
            >
              RUN
            </ShimmerButton>
          </div>
          {/* On every card in play, not only the first. */}
          {/* Same hint as Daily (red arrow to the RUG side, green to RUN), plus how to skip. */}
          {/* One line on short screens, so the attribution below still clears the tab bar. */}
          <p
            data-tour="hint"
            className="flex flex-col items-center gap-1 text-xs text-white/50 short:flex-row short:justify-center short:gap-4"
          >
            <span className="inline-flex items-center gap-2">
              <ArrowLeft size={14} className="text-rug" aria-hidden />
              Swipe the card
              <ArrowRight size={14} className="text-run" aria-hidden />
            </span>
            <span className="text-[0.6875rem] text-white/35">Scroll down to skip</span>
          </p>
        </>
      )}
      {/* The card stays on screen in every phase, so its CoinGecko attribution does too (rule 8). */}
      <Attribution className="short:gap-y-0 short:leading-tight" />
    </section>
  );
}

function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      role="status"
      aria-label="Dealing a card"
      className={`flex flex-col justify-center gap-3 ${className}`}
    >
      <div className="flex flex-col gap-4 rounded-3xl border border-line bg-surface-2 p-5">
        <div className="h-6 w-32 rounded-full bg-white/8 motion-safe:animate-pulse" />
        <div className="h-28 rounded-xl bg-white/5 motion-safe:animate-pulse" />
        <div className="grid grid-cols-2 gap-3">
          {[0, 1, 2, 3, 4, 5].map((k) => (
            <div key={k} className="h-9 rounded-lg bg-white/5 motion-safe:animate-pulse" />
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="h-12 rounded-full bg-white/5" />
        <div className="h-12 rounded-full bg-white/5" />
      </div>
    </div>
  );
}

function Failure({
  message,
  onRetry,
  className = "",
}: {
  message: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-4 px-6 text-center ${className}`}
    >
      <AlertWhen message={message} action={{ label: "Try again", run: onRetry }} />
      <p className="text-sm text-white/55">The cards did not load.</p>
      <button
        type="button"
        onClick={onRetry}
        className="h-12 rounded-full bg-cream px-6 font-semibold text-ink"
      >
        Try again
      </button>
    </div>
  );
}

function AllSeen({ className = "" }: { className?: string }) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-2 px-6 text-center ${className}`}
    >
      <p className="text-lg font-semibold">You have seen every card</p>
      <p className="text-sm text-white/65">Scroll up to look back at the cards you revealed.</p>
    </div>
  );
}
