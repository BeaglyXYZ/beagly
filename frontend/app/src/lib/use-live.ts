"use client";

import { useEffect, useState } from "react";

/**
 * A tick that keeps a screen live without a reload: it counts up every `ms` while the page is
 * visible, pauses while it is hidden, and ticks at once when the player comes back (tab shown,
 * window focused, back online). Put it in an effect's dependencies to re-read data on each tick.
 *
 * The backend has no push for lists (rooms, leaderboard) and balances live on devnet, so this is
 * short polling that only runs while someone is looking.
 */
export function useLive(ms: number): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let id: ReturnType<typeof setInterval> | null = null;
    const bump = () => setTick((t) => t + 1);
    const start = () => {
      if (id === null) id = setInterval(bump, ms);
    };
    const stop = () => {
      if (id !== null) clearInterval(id);
      id = null;
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        bump();
        start();
      } else stop();
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", bump);
    window.addEventListener("online", bump);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", bump);
      window.removeEventListener("online", bump);
    };
  }, [ms]);

  return tick;
}
