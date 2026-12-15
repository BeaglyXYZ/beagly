"use client";

import { type CSSProperties, type ReactNode, useSyncExternalStore } from "react";

/** Full phone height on screen: the 844px screen, the 12px bezel above and below, 24px margins. */
const PHONE = 844 + 24 + 48;

function subscribe(update: () => void) {
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}
// Rounded down: rounding up (e.g. 0.9956 → 0.996) made the page half a pixel too tall, so the
// window showed a scrollbar.
const zoom = () => String(Math.floor(Math.min(1, window.innerHeight / PHONE) * 1000) / 1000);

/** Sets `--phone-zoom` so the framed phone fits the window height without changing its shape. */
export function PhoneZoom({ className, children }: { className: string; children: ReactNode }) {
  const z = useSyncExternalStore(subscribe, zoom, () => "1");
  return (
    <div className={className} style={{ "--phone-zoom": z } as CSSProperties}>
      {children}
    </div>
  );
}
