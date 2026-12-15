import Link from "next/link";
import { Suspense } from "react";
import { AppNav } from "@/components/app-nav";
import { DailyLink } from "@/components/daily/daily-link";
import { PhoneFrame } from "@/components/phone-frame/phone-frame";
import { HowToPlay } from "@/components/tour/how-to-play";
import { UnderBar } from "@/components/under-bar";

/** The game screens: a slim top bar, the screen, the mode tabs at the bottom. */
export default function GameLayout({ children }: LayoutProps<"/">) {
  return (
    <PhoneFrame>
      <UnderBar />
      <div className="mx-auto flex min-h-[var(--app-h,100dvh)] max-w-md flex-col">
        {/* Transparent and above the screen: the Practice feed runs under it (-mt-14 there). */}
        <header className="pointer-events-none relative z-20 flex h-14 shrink-0 items-center justify-between px-4">
          <Link
            href="/"
            className="pointer-events-auto flex items-center gap-2 text-lg font-medium tracking-tight"
          >
            {/* biome-ignore lint/performance/noImgElement: small static SVG */}
            <img src="/logo.svg" alt="" width={28} height={31} />
            Beagly
          </Link>
          <div className="flex items-center gap-2">
            <Suspense fallback={null}>
              <DailyLink />
            </Suspense>
            <Suspense fallback={null}>
              <HowToPlay />
            </Suspense>
          </div>
        </header>
        <main className="flex min-h-0 flex-1 flex-col pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
          {children}
        </main>
        {/* AppNav reads the path (usePathname): in Suspense so dynamic routes can render around it. */}
        <Suspense fallback={null}>
          <AppNav />
        </Suspense>
      </div>
    </PhoneFrame>
  );
}
