"use client";

import { CircleHelp } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { replayTour, TOUR_EVENT } from "./tour";

/** Header button that plays the how-to-play tour again (on Practice, where the cards are). */
export function HowToPlay() {
  const path = usePathname();
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => {
        replayTour();
        if (path === "/play") window.dispatchEvent(new Event(TOUR_EVENT));
        else router.push("/play");
      }}
      aria-label="How to play"
      // Under 360px wide the header also holds the Daily chip: the icon alone, the name for screen readers.
      className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2 text-xs font-medium text-white/75 transition-colors hover:text-white min-[360px]:pr-3"
    >
      <CircleHelp size={15} strokeWidth={2} aria-hidden />
      <span className="hidden min-[360px]:inline">How to play</span>
    </button>
  );
}
