"use client";

import { useEffect } from "react";

// Ease in and out, gentler than cubic, so the camera move reads as a slow push-in.
const EASE = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;
// The first move (hero → step 1) carries the whole camera move, so it gets more time.
const LONG_MS = 2800;
const SHORT_MS = 800;
// Trackpads keep sending wheel events for a while after a flick (momentum). One gesture moves one
// stop: a new gesture is a wheel event after a pause, or one that is clearly stronger than the
// fading momentum before it.
const GESTURE_GAP_MS = 160;
const SWIPE_PX = 40;

/**
 * Guided scroll for the opening of the page: one wheel notch, swipe or arrow key moves to the next
 * stop with an eased animation. Stops: the top of the page and each How it works step
 * ([data-stop]); below the last step the page scrolls normally. Off for reduced motion.
 */
export function ScrollStops() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const track = document.getElementById("how-it-works");
    if (!track) return;

    const pageTop = (el: Element) => el.getBoundingClientRect().top + scrollY;
    const stops = () =>
      [0, ...[...track.querySelectorAll("[data-stop]")].map(pageTop)].map(Math.round);
    // Guided from the top of the page to the last step; past it the page scrolls normally, and
    // scrolling back up into How it works returns to the step stops.
    const guided = (dir: number) => {
      const last = stops().at(-1) ?? 0;
      const trackEnd = pageTop(track) + track.offsetHeight - innerHeight;
      return scrollY < last - 2 || (dir < 0 && scrollY <= trackEnd + 2);
    };

    let animating = false;
    let lastWheel = 0;
    let lastDelta = 0;
    let frame = 0;
    // One input during an animation is kept and played right after it, so nothing feels ignored.
    let queued = 0;
    let movedAt = 0;
    const go = (dir: number) => {
      const list = stops();
      const y = scrollY;
      const target =
        dir > 0 ? list.find((s) => s > y + 2) : [...list].reverse().find((s) => s < y - 2);
      if (target === undefined) return;
      const from = y;
      const ms = Math.abs(target - from) > innerHeight * 1.5 ? LONG_MS : SHORT_MS;
      const start = performance.now();
      movedAt = start;
      animating = true;
      const step = (now: number) => {
        const t = Math.min((now - start) / ms, 1);
        scrollTo(0, from + (target - from) * EASE(t));
        if (t < 1) {
          frame = requestAnimationFrame(step);
          return;
        }
        animating = false;
        const next = queued;
        queued = 0;
        if (next && guided(next)) go(next);
      };
      frame = requestAnimationFrame(step);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      const dir = Math.sign(e.deltaY);
      if (!dir || !guided(dir)) return;
      e.preventDefault();
      const now = performance.now();
      const size = Math.abs(e.deltaY);
      // While a move plays, a short pause in fading momentum may only be jank: then only a clearly
      // stronger event, or a full wheel notch well into the move, counts as a new gesture.
      const paused = now - lastWheel > GESTURE_GAP_MS;
      const stronger = size > lastDelta * 1.6 + 8;
      // (Mouse wheels send whole steps of ~100; trackpad momentum sends small, uneven values.)
      const notch = paused && size >= 50 && Number.isInteger(e.deltaY) && now - movedAt > 250;
      const newGesture = animating ? stronger || notch : paused || stronger;
      lastWheel = now;
      lastDelta = size;
      if (!newGesture) return;
      if (animating) queued = dir;
      else go(dir);
    };

    const keys: Record<string, number> = {
      ArrowDown: 1,
      PageDown: 1,
      " ": 1,
      ArrowUp: -1,
      PageUp: -1,
    };
    const onKey = (e: KeyboardEvent) => {
      const dir = keys[e.key];
      const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea, select");
      if (!dir || typing || e.altKey || e.metaKey || e.ctrlKey || !guided(dir)) return;
      e.preventDefault();
      const d = e.shiftKey && e.key === " " ? -1 : dir;
      if (animating) queued = d;
      else go(d);
    };

    let touchY = 0;
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      const dy = touchY - (e.touches[0]?.clientY ?? touchY);
      if (e.cancelable && guided(Math.sign(dy) || 1)) e.preventDefault();
    };
    const onTouchEnd = (e: TouchEvent) => {
      const dy = touchY - (e.changedTouches[0]?.clientY ?? touchY);
      if (Math.abs(dy) < SWIPE_PX) return;
      const dir = Math.sign(dy);
      if (!guided(dir)) return;
      if (animating) queued = dir;
      else go(dir);
    };

    addEventListener("wheel", onWheel, { passive: false });
    addEventListener("keydown", onKey);
    addEventListener("touchstart", onTouchStart, { passive: true });
    addEventListener("touchmove", onTouchMove, { passive: false });
    addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("wheel", onWheel);
      removeEventListener("keydown", onKey);
      removeEventListener("touchstart", onTouchStart);
      removeEventListener("touchmove", onTouchMove);
      removeEventListener("touchend", onTouchEnd);
    };
  }, []);

  return null;
}
