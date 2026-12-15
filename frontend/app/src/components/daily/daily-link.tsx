"use client";

import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Header chip to the Daily Challenge (#37), on every game screen; filled while on /daily. */
export function DailyLink() {
  const on = usePathname() === "/daily";
  return (
    <Link
      href="/daily"
      aria-current={on ? "page" : undefined}
      className={`pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border pr-3 pl-2.5 text-xs font-semibold transition-colors motion-reduce:transition-none ${
        on
          ? "border-accent/50 bg-accent/15 text-accent"
          : "border-accent/25 bg-accent/[0.07] text-accent/90 hover:bg-accent/12"
      }`}
    >
      <CalendarDays size={14} aria-hidden />
      Daily
    </Link>
  );
}
