import { ATTRIBUTION } from "@beagly/shared";

// Placeholder. The real screens (feed, swipe, reveal, lesson, progress) are Izhar's: see CLAUDE.md.
export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-3xl font-semibold">Beagly</h1>
      <p className="max-w-sm text-balance opacity-70">
        Spot the rug before it happens. Real Solana tokens, real outcomes, no money at risk.
      </p>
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
