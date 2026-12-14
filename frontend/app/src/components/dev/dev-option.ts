"use client";

import { useSyncExternalStore } from "react";

/** Dev-only design switches, compared in the dev panel. Remove once a design is picked. */
const EVENT = "beagly:dev:option";

function subscribe(update: () => void) {
  window.addEventListener(EVENT, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(EVENT, update);
    window.removeEventListener("storage", update);
  };
}

export function setDevOption(key: string, value: string) {
  window.localStorage.setItem(`beagly:dev:${key}`, value);
  window.dispatchEvent(new Event(EVENT));
}

export function useDevOption(key: string, fallback: string): string {
  return useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(`beagly:dev:${key}`) ?? fallback,
    () => fallback,
  );
}
