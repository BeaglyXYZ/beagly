"use client";

import { Download, Share } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

// "Install app" on Profile: puts Beagly on the home screen as a PWA.
// - Chrome and Edge (Android, desktop) fire `beforeinstallprompt`; we keep it and show an Install
//   button that opens the browser's own dialog.
// - iPhone and iPad Safari have no prompt: we show how to add it from the Share menu.
// - Installed already, or a browser that can't install: nothing is shown.

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type State = "hidden" | "prompt" | "ios";

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

// The prompt can fire before Profile mounts, so listen from the moment this module loads.
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installed = true;
    emit();
  });
}

const standalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** iPhone, iPod, and iPad (iPadOS reports itself as a Mac with touch). */
const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function snapshot(): State {
  if (installed || standalone()) return "hidden";
  if (deferred) return "prompt";
  if (isIOS()) return "ios";
  return "hidden";
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const mq = window.matchMedia("(display-mode: standalone)");
  mq.addEventListener("change", onChange);
  return () => {
    listeners.delete(onChange);
    mq.removeEventListener("change", onChange);
  };
}

/** The Install row for the Preferences list; renders nothing when Beagly can't be installed here. */
export function InstallRow() {
  const state = useSyncExternalStore(subscribe, snapshot, () => "hidden" as State);
  const [busy, setBusy] = useState(false);
  if (state === "hidden") return null;

  const install = async () => {
    const e = deferred;
    if (!e) return;
    setBusy(true);
    try {
      await e.prompt();
      const { outcome } = await e.userChoice;
      // The event works once: drop it either way (a new one fires if the browser allows again).
      deferred = null;
      if (outcome === "accepted") installed = true;
      emit();
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex items-center gap-3 p-3.5">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-accent">
        <Download size={18} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold">Install app</h3>
        {state === "prompt" ? (
          <p className="text-xs text-white/55">Open Beagly from your home screen, full screen.</p>
        ) : (
          <p className="text-xs text-white/55">
            Tap Share{" "}
            <Share
              size={12}
              className="inline-block -translate-y-px text-white/80"
              aria-label="Share"
            />
            , then Add to Home Screen.
          </p>
        )}
      </div>
      {state === "prompt" && (
        <button
          type="button"
          onClick={() => void install()}
          disabled={busy}
          className="inline-flex h-8 shrink-0 items-center rounded-full bg-accent px-3.5 text-xs font-semibold text-ink transition-transform active:scale-[0.97] disabled:opacity-45 motion-reduce:transition-none"
        >
          Install
        </button>
      )}
    </li>
  );
}
