import { Attribution } from "@/components/attribution";
import { Hero } from "@/components/hero";
import { HowItWorks } from "@/components/how-it-works";
import { RoomBackdrop } from "@/components/room-backdrop";
import { ScrollStops } from "@/components/scroll-stops";
import { SiteNav } from "@/components/site-nav";
import { EXAMPLE_CARD, EXAMPLE_REVEAL } from "@/content/example-reveal";

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

// Hero first; the sections under it (how a round works, why it is fair, demo) follow in later PRs.
export default function Landing() {
  return (
    <>
      <SiteNav appUrl={appUrl} />
      <ScrollStops />
      <main>
        {/* Hero and How it works share one background: the room, then its evidence board. */}
        <div className="relative">
          <RoomBackdrop />
          <Hero appUrl={appUrl} />
          <HowItWorks card={EXAMPLE_CARD} reveal={EXAMPLE_REVEAL} />
        </div>
      </main>
      <footer className="flex justify-center px-6 py-8">
        <Attribution />
      </footer>
    </>
  );
}
