"use client";

import { Timer, Trophy, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { RoyaleRules } from "@/lib/royale";

/** Wall clock in unix seconds (fractional), refreshed every `ms`. Null before mount (SSR). */
export function useNow(ms = 1000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now() / 1000);
    const id = setInterval(() => setNow(Date.now() / 1000), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** "4:05", "1:02:09"; "0:00" once past. */
export function clock(secs: number): string {
  const s = Math.max(0, Math.ceil(secs));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** The rules as three short lines with icons, from the onchain RoyaleSettings. */
export function RulesList({
  rules,
  feeBps,
}: {
  rules: RoyaleRules | null;
  feeBps?: number | null;
}) {
  const fee = feeBps ?? rules?.feeBps;
  return (
    <ul className="flex flex-col gap-2 text-xs text-white/65">
      <li className="flex items-center gap-2">
        <Timer size={14} className="shrink-0 text-accent" aria-hidden />
        {rules ? `${rules.pickSecs} seconds to call each card` : "A short timer on each card"}
      </li>
      <li className="flex items-center gap-2">
        <X size={14} className="shrink-0 text-rug" aria-hidden />A wrong call or no call knocks you
        out
      </li>
      <li className="flex items-center gap-2">
        <Trophy size={14} className="shrink-0 text-run" aria-hidden />
        {rules ? `After ${rules.roundsMax} rounds` : "At the end"}, survivors share the pot
        {fee != null ? `, less ${(fee / 100).toLocaleString("en-US")}%` : ""}
      </li>
    </ul>
  );
}
