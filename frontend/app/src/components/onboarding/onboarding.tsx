import Link from "next/link";

/**
 * First screen (issue #29): what Beagly is, the public RUG/RUN rule in plain words, that tUSDC has
 * no value, and Practice (no wallet) as the way in. One short scrolling page, phone-first, with the
 * main action pinned to the bottom so it is always in reach.
 */

const STEPS = [
  {
    title: "Read the card",
    text: "A real Solana token as it looked 24 hours after launch. Its name stays hidden.",
  },
  {
    title: "Swipe RUG or RUN",
    text: "Left if you think it died in its first week, right if you think it made it.",
  },
  {
    title: "See the reveal",
    text: "The chart plays to day 7, the token's name shows up, and you see the clue you missed.",
  },
] as const;

const MODES = [
  {
    href: "/play",
    name: "Practice",
    tag: "Start here",
    text: "Free, no wallet. Every answer can be checked on Solana.",
  },
  {
    href: "/quick",
    name: "Quick",
    tag: "Devnet tUSDC",
    text: "Predict against the house with test tokens, settled on Solana after each swipe.",
  },
  {
    href: "/royale",
    name: "Battle Royale",
    tag: "Rooms",
    text: "Everyone swipes the same cards. A wrong call knocks you out.",
  },
] as const;

export function Onboarding() {
  return (
    <div className="mx-auto flex min-h-[var(--app-h,100dvh)] max-w-md flex-col">
      <header className="flex h-14 shrink-0 items-center px-4">
        <span className="flex items-center gap-2 text-lg font-medium tracking-tight">
          {/* biome-ignore lint/performance/noImgElement: small static SVG */}
          <img src="/logo.svg" alt="" width={28} height={31} />
          Beagly
        </span>
      </header>

      <main className="flex flex-1 flex-col gap-10 px-4 pb-[calc(9rem+env(safe-area-inset-bottom))]">
        {/* What it is */}
        <section
          aria-labelledby="onb-title"
          className="relative overflow-hidden rounded-3xl bg-surface"
        >
          <div className="relative z-10 flex flex-col gap-3 p-5 pr-[44%]">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">
              RUG/RUN prediction market
            </p>
            <h1 id="onb-title" className="text-4xl font-semibold leading-none tracking-tight">
              Rug or run?
            </h1>
            <p className="text-[15px] leading-snug text-white/75">
              Learn to spot rugs on real Solana tokens. Look at a token from its first day, then
              predict if it survives the week.
            </p>
          </div>
          <picture>
            <source type="image/avif" srcSet="/onboarding/beagly-point.avif" />
            <img
              src="/onboarding/beagly-point.webp"
              alt="Beagly, a detective beagle, pointing at the card"
              width={928}
              height={1152}
              fetchPriority="high"
              className="pointer-events-none absolute -right-6 bottom-0 h-[104%] w-auto max-w-none select-none"
            />
          </picture>
        </section>

        {/* The rule */}
        <section aria-labelledby="onb-rule" className="flex flex-col gap-3">
          <h2 id="onb-rule" className="text-lg font-semibold">
            The rule, in plain words
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-2 rounded-2xl border border-rug/30 bg-rug/10 p-4">
              <span className="text-sm font-bold tracking-wide text-rug">← RUG</span>
              <p className="text-sm leading-snug text-white/80">
                The token did not survive its first week. By day 7 its price fell to under a tenth
                of the price on the card, or trading almost stopped.
              </p>
            </div>
            <div className="flex flex-col gap-2 rounded-2xl border border-run/30 bg-run/10 p-4">
              <span className="text-sm font-bold tracking-wide text-run">RUN →</span>
              <p className="text-sm leading-snug text-white/80">
                The token made it through its first week. That never means it is safe.
              </p>
            </div>
          </div>
          <p className="text-sm leading-snug text-white/60">
            The rule is public and the same for every card. Each answer is locked on Solana before
            you see the card, so anyone can check it.
          </p>
        </section>

        {/* How a card works */}
        <section aria-labelledby="onb-steps" className="flex flex-col gap-3">
          <h2 id="onb-steps" className="text-lg font-semibold">
            How it works
          </h2>
          <ol className="flex flex-col gap-2">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3 rounded-2xl bg-surface p-4">
                <span
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-ink"
                >
                  {i + 1}
                </span>
                <div className="flex flex-col gap-0.5">
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="text-sm leading-snug text-white/70">{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* Modes */}
        <section aria-labelledby="onb-modes" className="flex flex-col gap-3">
          <h2 id="onb-modes" className="text-lg font-semibold">
            Three ways to play
          </h2>
          <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-2xl bg-surface">
            {MODES.map((m) => (
              <li key={m.href}>
                <Link
                  href={m.href}
                  className="flex items-center gap-3 p-4 transition-colors hover:bg-surface-2 motion-reduce:transition-none"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className="font-semibold">{m.name}</span>
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/70">
                        {m.tag}
                      </span>
                    </span>
                    <span className="text-sm leading-snug text-white/70">{m.text}</span>
                  </div>
                  <span aria-hidden="true" className="text-white/40">
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="rounded-2xl border border-accent/30 bg-accent/10 p-4 text-sm leading-snug text-white/80">
            <span className="font-semibold text-accent">tUSDC is a test token.</span> It lives on
            Solana devnet and has no real value.
          </p>
        </section>
      </main>

      {/* Main action, always in reach */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
        <div className="mx-auto flex max-w-md flex-col items-stretch gap-1 px-4 pt-3 pb-2">
          <Link
            href="/play"
            className="flex h-14 items-center justify-center rounded-full bg-cream text-lg font-semibold text-ink transition-transform active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100"
          >
            Start practicing
          </Link>
          <p className="text-center text-xs text-white/50">Free, no wallet needed</p>
          <Link
            href="/quick"
            className="flex h-10 items-center justify-center text-sm font-medium text-white/70 hover:text-white"
          >
            Try Quick with devnet tUSDC →
          </Link>
        </div>
      </div>
    </div>
  );
}
