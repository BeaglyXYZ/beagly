"use client";

import { type ReactNode, useEffect } from "react";
import { PHONE_HEIGHT } from "./phone-height";

/**
 * Keeps `--phone-zoom` on the root so the framed phone fits the window height without changing
 * its shape. The first value is set before the first paint by an inline script in the root layout
 * (same formula), so a reload never shows the phone full size first; this follows resizes.
 * Rounded down: rounding up (e.g. 0.9956 → 0.996) made the page half a pixel too tall, so the
 * window showed a scrollbar.
 */
export function PhoneZoom({ className, children }: { className: string; children: ReactNode }) {
  useEffect(() => {
    const set = () =>
      document.documentElement.style.setProperty(
        "--phone-zoom",
        String(Math.floor(Math.min(1, window.innerHeight / PHONE_HEIGHT) * 1000) / 1000),
      );
    set();
    window.addEventListener("resize", set);
    return () => window.removeEventListener("resize", set);
  }, []);
  return <div className={className}>{children}</div>;
}
