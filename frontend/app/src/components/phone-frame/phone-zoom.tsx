"use client";

import { type CSSProperties, type ReactNode, useSyncExternalStore } from "react";

/** Full phone height on screen: the 844px screen, the 12px bezel above and below, 24px margins. */
const PHONE = 844 + 24 + 48;

function subscribe(update: () => void) {
  window.addEventListener("resize", update);
  return () => window.removeEventListener("resize", update);
}
const zoom = () => String(Math.min(1, window.innerHeight / PHONE).toFixed(3));

/** Sets `--phone-zoom` so the framed phone fits the window height without changing its shape. */
export function PhoneZoom({ className, children }: { className: string; children: ReactNode }) {
  const z = useSyncExternalStore(subscribe, zoom, () => "1");
  return (
    <div className={className} style={{ "--phone-zoom": z } as CSSProperties}>
      {children}
    </div>
  );
}
