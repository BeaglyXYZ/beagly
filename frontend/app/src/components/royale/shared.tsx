"use client";

import Link from "next/link";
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

const feeText = (bps: number) => `${(bps / 100).toLocaleString("en-US")}%`;

/** The rules in one short paragraph, from the onchain RoyaleSettings (unknown parts left out). */
export function RulesLine({
  rules,
  feeBps,
}: {
  rules: RoyaleRules | null;
  feeBps?: number | null;
}) {
  const fee = feeBps ?? rules?.feeBps;
  return (
    <p className="text-sm text-white/70">
      Everyone gets the same card each round. Predict RUG or RUN before the
      {rules ? ` ${rules.pickSecs}-second` : ""} timer ends: a wrong pick or no pick knocks you out
      (if everyone misses, nobody is out that round). The last players standing
      {rules ? ` after ${rules.roundsMax} rounds` : ""} split the pot
      {fee != null ? `, less a ${feeText(fee)} fee` : ""}.
    </p>
  );
}

/** Sends a player without a deposit or session key to /me, like Quick does. */
export function SetupNotice({
  status,
  hasPlayer,
  lowBalance,
}: {
  status: string;
  hasPlayer: boolean;
  lowBalance?: string | null;
}) {
  const text = !hasPlayer
    ? "First get free test tUSDC and deposit it. You sign once; after that there are no wallet popups and you need no SOL."
    : status !== "active"
      ? status === "elsewhere"
        ? "Your session key is in another browser. Renew it here to play."
        : "Your session key is missing or expired. Renew it to play."
      : `Your Beagly balance is below the ${lowBalance} entry. Deposit more test tUSDC.`;
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <p className="text-sm text-white/70">{text}</p>
      <Link
        href="/me"
        className="self-start rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-ink"
      >
        Go to wallet settings
      </Link>
    </div>
  );
}
