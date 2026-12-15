"use client";

import { GraduationCap, type LucideIcon, Swords, Trophy, User, Zap } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/play", label: "Practice", icon: GraduationCap },
  { href: "/quick", label: "Quick", icon: Zap },
  { href: "/royale", label: "Royale", icon: Swords },
  { href: "/ranks", label: "Ranks", icon: Trophy },
  { href: "/profile", label: "Profile", icon: User },
] satisfies { href: string; label: string; icon: LucideIcon }[];

/**
 * The bottom tab bar of the game: a floating pill. Inactive tabs show only their icon; the
 * tab on screen grows to show its label too. Plain CSS transitions (no animation library),
 * switched off for prefers-reduced-motion.
 */
export function AppNav() {
  const path = usePathname();
  return (
    <nav
      data-tour="nav"
      aria-label="Modes"
      // Lifted with `bottom`, not padding: a fixed element touching the screen's bottom edge makes
      // Safari 26 paint its toolbar area with that element's colour (a black band) instead of
      // letting the page show through behind the floating toolbar.
      className="pointer-events-none fixed inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-3"
    >
      {/* No drop shadow: next to a backdrop blur, Safari cuts the shadow off in a straight line. */}
      <div className="pointer-events-auto relative isolate rounded-full">
        <span
          aria-hidden
          className="absolute inset-0 transform-gpu overflow-hidden rounded-full border border-white/[0.06] bg-[#141417]/85 shadow-[inset_0_1px_0_rgb(255_255_255/0.12)] backdrop-blur-xl"
        />
        <ul className="relative flex items-center gap-1 rounded-full border border-transparent p-1.5 min-[360px]:gap-1.5 min-[380px]:gap-2">
          {TABS.map((t) => {
            const on = path === t.href || path.startsWith(`${t.href}/`);
            return (
              <li key={t.href}>
                <Link
                  href={t.href}
                  // The tour's last step lights Profile, where a wallet is connected.
                  data-tour={t.href === "/profile" ? "connect" : undefined}
                  aria-current={on ? "page" : undefined}
                  aria-label={t.label}
                  className={`group flex h-12 items-center rounded-full pl-2 outline-none min-[360px]:pl-2.5 min-[380px]:pl-3 transition-[background-color,box-shadow,padding,transform] duration-300 ease-[cubic-bezier(0.34,1.3,0.64,1)] focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95 motion-reduce:transition-none ${
                    on
                      ? "bg-[#29292c] pr-2.5 min-[360px]:pr-3 min-[380px]:pr-4 shadow-[0_7px_18px_rgb(0_0_0/0.34),inset_0_1px_0_rgb(255_255_255/0.06),inset_0_2px_0_rgb(255_255_255/0.18)]"
                      : "bg-[#202023] pr-2 min-[360px]:pr-2.5 min-[380px]:pr-3 shadow-[0_3px_9px_rgb(0_0_0/0.25),inset_0_1px_0_rgb(255_255_255/0.035),inset_0_2px_0_rgb(255_255_255/0.15)] hover:scale-[1.045]"
                  }`}
                >
                  <t.icon
                    size={22}
                    strokeWidth={1.9}
                    aria-hidden
                    className={`shrink-0 transition-[color,opacity,transform] duration-300 motion-reduce:transition-none ${
                      on ? "scale-[1.03] text-accent" : "text-white opacity-75"
                    }`}
                  />
                  {/* The label opens by growing its grid column from 0fr to 1fr. */}
                  <span
                    aria-hidden
                    className={`grid transition-[grid-template-columns,opacity,translate,margin] duration-300 ease-[cubic-bezier(0.34,1.3,0.64,1)] motion-reduce:transition-none ${
                      on
                        ? "ml-1 grid-cols-[1fr] min-[360px]:ml-1.5 min-[380px]:ml-2 translate-x-0 opacity-100"
                        : "ml-0 grid-cols-[0fr] -translate-x-2 opacity-0"
                    }`}
                  >
                    <span className="overflow-hidden whitespace-nowrap text-sm font-semibold tracking-[0.01em] text-white">
                      {t.label}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}
