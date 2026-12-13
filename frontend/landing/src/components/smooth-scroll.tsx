"use client";

import { useEffect } from "react";

/** How far the page closes the gap to the wheel's target each frame (at 60 fps). Lower = smoother, longer glide. */
const EASE = 0.08;

/** A scrollable element under the pointer that can still move in that direction keeps the wheel. */
function innerScroller(path: EventTarget[], dy: number) {
  for (const node of path) {
    if (
      !(node instanceof HTMLElement) ||
      node === document.body ||
      node === document.documentElement
    )
      continue;
    const { overflowY } = getComputedStyle(node);
    if (overflowY !== "auto" && overflowY !== "scroll") continue;
    if (dy > 0 ? node.scrollTop + node.clientHeight < node.scrollHeight - 1 : node.scrollTop > 0)
      return true;
  }
  return false;
}

/**
 * Smooth wheel scrolling: the wheel moves a target and the page glides to it, so every notch
 * and trackpad flick eases in and out instead of jumping. Touch, keys, the scrollbar and
 * anchor links keep the browser's own scrolling. Off for reduced motion.
 */
export function SmoothScroll() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let target = scrollY;
    let current = scrollY;
    let running = false;
    let last = 0;
    let frame = 0;

    const max = () => document.documentElement.scrollHeight - innerHeight;

    const step = (now: number) => {
      const dt = Math.min(now - last || 16.7, 64);
      last = now;
      current += (target - current) * (1 - (1 - EASE) ** (dt / 16.7));
      if (Math.abs(target - current) < 0.4) {
        current = target;
        running = false;
      }
      scrollTo(0, current);
      frame = running ? requestAnimationFrame(step) : 0;
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; // pinch zoom, sideways swipes
      if (innerScroller(e.composedPath(), e.deltaY)) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
      if (!running) {
        target = current = scrollY;
        last = performance.now();
      }
      target = Math.max(0, Math.min(max(), target + e.deltaY * unit));
      if (!running) {
        running = true;
        frame = requestAnimationFrame(step);
      }
    };

    // Keys, the scrollbar or a link moved the page: stop gliding and start from there next time.
    const onScroll = () => {
      if (running && Math.abs(scrollY - current) > 2) {
        running = false;
        cancelAnimationFrame(frame);
      }
    };

    addEventListener("wheel", onWheel, { passive: false });
    addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("wheel", onWheel);
      removeEventListener("scroll", onScroll);
    };
  }, []);

  return null;
}
