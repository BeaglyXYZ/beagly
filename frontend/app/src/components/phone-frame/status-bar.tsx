"use client";

import { useSyncExternalStore } from "react";

/** The clock: re-reads the time every 10 seconds; empty on the server so hydration matches. */
function subscribe(tick: () => void) {
  const id = setInterval(tick, 10_000);
  return () => clearInterval(id);
}
const now = () =>
  // 12-hour clock without AM/PM, as on an iPhone.
  new Date()
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    .replace(/\s?[AP]M$/i, "");

/** The iPhone status bar drawn in the phone frame: time on the left, signal, Wi-Fi and battery. */
export function StatusBar({ className }: { className: string }) {
  const time = useSyncExternalStore(subscribe, now, () => "");
  return (
    <div className={className} aria-hidden>
      <span>{time}</span>
      <span />
      <span>
        <svg aria-hidden width="18" height="12" viewBox="0 0 18 12" fill="currentColor">
          <rect x="0" y="8" width="3" height="4" rx="1" />
          <rect x="5" y="5.5" width="3" height="6.5" rx="1" />
          <rect x="10" y="3" width="3" height="9" rx="1" />
          <rect x="15" y="0" width="3" height="12" rx="1" />
        </svg>
        <svg aria-hidden width="16" height="12" viewBox="0 0 16 12" fill="currentColor">
          <path d="M8 2.2c2.3 0 4.4.9 6 2.4l1.2-1.3A10.3 10.3 0 0 0 8 .4 10.3 10.3 0 0 0 .8 3.3L2 4.6a8.6 8.6 0 0 1 6-2.4Z" />
          <path d="M8 5.6c1.4 0 2.6.5 3.6 1.4l1.2-1.3A7 7 0 0 0 8 3.8a7 7 0 0 0-4.8 1.9L4.4 7A5.2 5.2 0 0 1 8 5.6Z" />
          <path d="M8 9c.6 0 1.1.2 1.5.6L8 11.3 6.5 9.6c.4-.4.9-.6 1.5-.6Z" />
        </svg>
        <svg aria-hidden width="27" height="13" viewBox="0 0 27 13" fill="none">
          <rect
            x="0.5"
            y="0.5"
            width="23"
            height="12"
            rx="3.8"
            stroke="currentColor"
            opacity="0.4"
          />
          <rect x="2" y="2" width="20" height="9" rx="2.5" fill="currentColor" />
          <path
            d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z"
            fill="currentColor"
            opacity="0.45"
          />
        </svg>
      </span>
    </div>
  );
}
