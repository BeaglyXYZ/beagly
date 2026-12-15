"use client";

// Player preferences (Profile, #58), kept in this browser only.
// - Reduce motion: on top of the device's prefers-reduced-motion. When on, <html data-motion="reduce">
//   switches the Tailwind motion-reduce / motion-safe variants (globals.css) and reducedMotion()
//   below, which every JS animation checks.
// - Haptics: a short vibration when a call is made and when the answer shows (where the browser
//   supports navigator.vibrate; iPhone Safari does not).

import { PREFS_KEY } from "./prefs-key";

export { PREFS_KEY };

export interface Prefs {
  reduceMotion: boolean;
  haptics: boolean;
}

const EVENT = "beagly:prefs";
const DEFAULTS: Prefs = { reduceMotion: false, haptics: true };
const MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let cached: Prefs | null = null;

export function readPrefs(): Prefs {
  if (cached) return cached;
  if (typeof window === "undefined") return DEFAULTS;
  try {
    cached = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    cached = DEFAULTS;
  }
  return cached as Prefs;
}

export function writePrefs(patch: Partial<Prefs>) {
  cached = { ...readPrefs(), ...patch };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(cached));
  } catch {
    // Private mode: the choice lasts for this visit only.
  }
  applyMotion();
  window.dispatchEvent(new Event(EVENT));
}

/** Mirrors the reduce-motion choice onto <html> (also done before paint by the script in the root layout). */
export function applyMotion() {
  if (readPrefs().reduceMotion) document.documentElement.dataset.motion = "reduce";
  else delete document.documentElement.dataset.motion;
}

/** The device asks for less motion (the system setting). */
export const systemReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia(MOTION_QUERY).matches;

/** Less motion, from the device or from the player's choice. Every animation checks this. */
export const reducedMotion = () => systemReducedMotion() || readPrefs().reduceMotion;

/** Calls `onChange` when the prefs or the system motion setting change. */
export function subscribePrefs(onChange: () => void) {
  const mq = window.matchMedia(MOTION_QUERY);
  mq.addEventListener("change", onChange);
  window.addEventListener(EVENT, onChange);
  // Another tab changed them.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== PREFS_KEY) return;
    cached = null;
    applyMotion();
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    mq.removeEventListener("change", onChange);
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export const hapticsSupported = () =>
  typeof navigator !== "undefined" && typeof navigator.vibrate === "function";

const PATTERN = { call: 12, right: [14, 60, 14], wrong: 70 } as const;

/** A short vibration, when the player has haptics on and the browser supports it. */
export function haptic(kind: keyof typeof PATTERN) {
  if (!readPrefs().haptics || !hapticsSupported()) return;
  try {
    navigator.vibrate(PATTERN[kind] as number | number[]);
  } catch {
    // Some browsers throw before the first tap; nothing to do.
  }
}
