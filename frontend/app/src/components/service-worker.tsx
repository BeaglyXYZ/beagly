"use client";

import { useEffect } from "react";

/**
 * Registers /sw.js (public/sw.js), whose only job is an offline page for page loads. Production
 * only: in development a service worker would serve stale pages across hot reloads, so any one
 * left from a production run on this origin is removed instead.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        // Not fatal: the app works the same without it.
      });
    } else {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())));
    }
  }, []);
  return null;
}
