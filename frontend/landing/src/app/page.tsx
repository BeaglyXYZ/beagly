import { Cta } from "@/components/cta";
import { Demo } from "@/components/demo";
import { Fair } from "@/components/fair";
import { Hero } from "@/components/hero";
import { HowItWorks } from "@/components/how-it-works";
import { Loader } from "@/components/loader";
import { Modes } from "@/components/modes";
import { RoomBackdrop } from "@/components/room-backdrop";
import { SiteFooter } from "@/components/site-footer";
import { SiteNav } from "@/components/site-nav";
import { SmoothScroll } from "@/components/smooth-scroll";
import { EXAMPLE_CARD, EXAMPLE_REVEAL } from "@/content/example-reveal";

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

// Hero first; the sections under it (how a round works, why it is fair, demo) follow in later PRs.
export default function Landing() {
  return (
    <>
      <Loader />
      <SiteNav appUrl={appUrl} />
      <SmoothScroll />
      <main>
        {/* Hero and How it works share one background: the room, then its evidence board. */}
        <div className="relative">
          <RoomBackdrop />
          <Hero appUrl={appUrl} />
          <HowItWorks card={EXAMPLE_CARD} reveal={EXAMPLE_REVEAL} />
          {/* A stretch of bare board between How it works and the Modes sheet. */}
          <div aria-hidden="true" className="h-[28svh]" />
        </div>
        <Modes />
        <Fair card={EXAMPLE_CARD} reveal={EXAMPLE_REVEAL} />
        <Demo />
        <Cta appUrl={appUrl} card={EXAMPLE_CARD} />
      </main>
      <SiteFooter appUrl={appUrl} />
    </>
  );
}
