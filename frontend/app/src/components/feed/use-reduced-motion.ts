"use client";

import { useSyncExternalStore } from "react";
import { reducedMotion, subscribePrefs } from "@/lib/prefs";

/**
 * True when the player wants less motion, from the device (prefers-reduced-motion) or from the
 * Reduce motion switch on Profile: no fly or rotate animations then.
 */
export function useReducedMotion() {
  return useSyncExternalStore(subscribePrefs, reducedMotion, () => false);
}
