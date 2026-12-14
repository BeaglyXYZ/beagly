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
      className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] pr-3 pl-2 text-xs font-medium text-white/75 transition-colors hover:text-white"
    >
      <CircleHelp size={15} strokeWidth={2} aria-hidden />
      How to play
    </button>
  );
}
