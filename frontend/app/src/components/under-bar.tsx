"use client";

import { type CSSProperties, useEffect, useState, useSyncExternalStore } from "react";

// The same height for script: overlays follow it, including sheets that open on load.
let underBar = 0;
const listeners = new Set<() => void>();
const setUnderBar = (px: number) => {
  underBar = px;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * Sets `--under-bar`: the height behind Safari's floating bottom toolbar on iPhone and iPad
 * (iOS 26), which full-screen scrollers like the Practice feed run under so the page shows
 * through it. CSS has no unit for it there (100lvh and 100dvh both stop above the toolbar), so it
 * is the screen's height less the visible height. 0 everywhere else, and in the installed app
 * (no browser toolbar). Kept in step with rotation and the toolbar showing or hiding.
 */
export function UnderBar() {
  useEffect(() => {
    const ua = navigator.userAgent;
    const ios = /iP(hone|od|ad)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const installed =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as { standalone?: boolean }).standalone === true;
    if (!ios || installed) return;
    const root = document.documentElement;
    const set = () => {
      const { width, height } = window.screen;
      const landscape = window.matchMedia("(orientation: landscape)").matches;
      const full = landscape ? Math.min(width, height) : Math.max(width, height);
      // Clamped: a toolbar is never taller than this; anything more is a wrong reading.
      const under = Math.min(Math.max(full - window.innerHeight, 0), 120);
      root.style.setProperty("--under-bar", `${under}px`);
      setUnderBar(under);
    };
    set();
    window.addEventListener("resize", set);
    window.visualViewport?.addEventListener("resize", set);
    return () => {
      window.removeEventListener("resize", set);
      window.visualViewport?.removeEventListener("resize", set);
      root.style.removeProperty("--under-bar");
      setUnderBar(0);
    };
  }, []);
  return null;
}

export const useUnderBar = () =>
  useSyncExternalStore(
    subscribe,
    () => underBar,
    () => 0,
  );

/**
 * Where a full-screen overlay (sheet, dialog, tour) sits. Normally fixed to the screen. Under
 * Safari's floating toolbar (iPhone, iOS 26) it is part of the page instead: Safari cuts fixed
 * elements off above its toolbar and paints the toolbar solid when a full-width fixed layer meets
 * the bottom edge, while the page itself shows through. So the overlay covers the visible part
 * plus the toolbar's height (`under`, which the overlay pads its bottom content by), and the page
 * does not scroll while it is open, so it stays put.
 */
export function usePageLayer(): { under: number; className: string; style?: CSSProperties } {
  const under = useUnderBar();
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    if (under <= 0) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    const read = () => setBox({ top: window.scrollY, height: window.innerHeight + under });
    read();
    window.addEventListener("resize", read);
    return () => {
      window.removeEventListener("resize", read);
      root.style.overflow = overflow;
      setBox(null);
    };
  }, [under]);
  if (under <= 0 || !box) return { under: 0, className: "fixed inset-0" };
  return { under, className: "absolute inset-x-0", style: { top: box.top, height: box.height } };
}
