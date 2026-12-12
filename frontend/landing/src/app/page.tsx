import { ATTRIBUTION } from "@beagly/shared";

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

// Placeholder. The real landing page (hero, how it works, proof on Solana, demo) is Izhar's: see CLAUDE.md.
export default function Landing() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-4xl font-semibold">Beagly</h1>
      <p className="max-w-md text-balance opacity-70">
        Learn to spot a rug on real Solana tokens before it costs you. Free, no wallet needed.
      </p>
      <a href={appUrl} className="rounded-full bg-foreground px-6 py-3 text-background">
        Play now
      </a>
      <footer className="text-xs opacity-60">
        <a href={ATTRIBUTION.onchain.href} target="_blank" rel="noreferrer">
          {ATTRIBUTION.onchain.text}
        </a>
        {" · "}
        <a href={ATTRIBUTION.api.href} target="_blank" rel="noreferrer">
          {ATTRIBUTION.api.text}
        </a>
      </footer>
    </main>
  );
}
