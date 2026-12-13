import { ATTRIBUTION } from "@beagly/shared";
import { Hero } from "@/components/hero";
import { SiteNav } from "@/components/site-nav";

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

// Hero first; the sections under it (how a round works, why it is fair, demo) follow in later PRs.
export default function Landing() {
  return (
    <>
      <SiteNav appUrl={appUrl} />
      <main>
        <Hero appUrl={appUrl} />
      </main>
      <footer className="flex justify-center px-6 py-8 text-xs text-white/50">
        <p>
          <a href={ATTRIBUTION.onchain.href} target="_blank" rel="noreferrer">
            {ATTRIBUTION.onchain.text}
          </a>
          {" · "}
          <a href={ATTRIBUTION.api.href} target="_blank" rel="noreferrer">
            {ATTRIBUTION.api.text}
          </a>
        </p>
      </footer>
    </>
  );
}
