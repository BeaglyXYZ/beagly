import type { ChartPoint, DisguisedCard, Reveal } from "@beagly/shared";
import { type ReactNode, useId } from "react";
import { showSymbol } from "@/lib/format";
import styles from "./phone-card.module.css";

/** Which step of a round the screen shows: the card, the swipe, or the reveal. */
export type CardStep = 0 | 1 | 2;

const pct = (x: number | null) =>
  x === null
    ? "—"
    : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(Math.abs(x) >= 100 ? 0 : 1)}%`;
/** Like the app: a rise past +1000% reads as a multiple. */
const growth = (x: number | null) => {
  if (x === null || x < 1000) return pct(x);
  const m = 1 + x / 100;
  return `×${m >= 1e4 ? `${(m / 1e3).toFixed(1)}K` : Math.round(m).toLocaleString("en-US")}`;
};
const tone = (v: string) =>
  v.startsWith("−") ? styles.down : v.startsWith("+") || v.startsWith("×") ? styles.up : "";

/** Closing prices as an SVG polyline in a 100 x 40 box. */
export function line(points: ChartPoint[]) {
  const cs = points.map((p) => p.c);
  const min = Math.min(...cs);
  const max = Math.max(...cs);
  const last = points.length - 1 || 1;
  return points
    .map(
      (p, i) =>
        `${((i / last) * 100).toFixed(2)},${(38 - ((p.c - min) / (max - min || 1)) * 34).toFixed(2)}`,
    )
    .join(" ");
}

/** The card chart as the app draws it: a line, an area under it, and the end point. */
function cardChart(points: ChartPoint[]) {
  const pts = line(points);
  const last = pts.split(" ").pop()?.split(",") ?? ["100", "20"];
  return { pts, area: `0,40 ${pts} 100,40`, end: { x: Number(last[0]), y: Number(last[1]) } };
}

/**
 * The reveal chart in a 100 x 44 box, log price scale: launch to the card (dim), the card to day 7
 * (the answer, drawn on reveal) and day 7 to day 30 ("what came after", apart from the answer).
 */
function revealChart(r: Reveal) {
  const all = [...r.chartToAnswer, ...r.chartAfter];
  const ys = all.map((p) => Math.log10(Math.max(p.c, 1e-6)));
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const maxH = Math.max(all[all.length - 1]?.h ?? 720, 169);
  const x = (h: number) =>
    h <= 24
      ? (h / 24) * 12
      : h <= 168
        ? 12 + ((h - 24) / 144) * 60
        : 72 + ((h - 168) / (maxH - 168)) * 28;
  const y = (c: number) => 42 - ((Math.log10(Math.max(c, 1e-6)) - lo) / (hi - lo || 1)) * 38;
  const pts = (ps: ChartPoint[]) =>
    ps.map((p) => `${x(p.h).toFixed(2)},${y(p.c).toFixed(2)}`).join(" ");
  const toCard = r.chartToAnswer.filter((p) => p.h <= 24);
  const fromCard = r.chartToAnswer.filter((p) => p.h >= 24);
  const lastAnswer = r.chartToAnswer[r.chartToAnswer.length - 1];
  return {
    before: pts(toCard),
    answer: pts(fromCard),
    after: pts(lastAnswer ? [lastAnswer, ...r.chartAfter] : r.chartAfter),
    cardX: x(24),
    d7X: x(168),
  };
}

// Lucide icons (ISC), inlined so the landing needs no icon package.
const Icon = ({ children }: { children: ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
const GradCap = () => (
  <Icon>
    <path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z" />
    <path d="M22 10v6" />
    <path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5" />
  </Icon>
);
const Zap = () => (
  <Icon>
    <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />
  </Icon>
);
const Swords = () => (
  <Icon>
    <path d="M14.5 17.5 3 6V3h3l11.5 11.5" />
    <path d="m13 19 6-6" />
    <path d="m16 16 4 4" />
    <path d="m19 21 2-2" />
    <path d="M14.5 6.5 18 3h3v3l-3.5 3.5" />
    <path d="m5 14 4 4" />
    <path d="m7 17-3 3" />
    <path d="m3 19 2 2" />
  </Icon>
);
const User = () => (
  <Icon>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </Icon>
);
const Help = () => (
  <Icon>
    <circle cx="12" cy="12" r="10" />
    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
    <path d="M12 17h.01" />
  </Icon>
);
const Swap = () => (
  <Icon>
    <path d="M8 3 4 7l4 4" />
    <path d="M4 7h16" />
    <path d="m16 21 4-4-4-4" />
    <path d="M20 17H4" />
  </Icon>
);
const Check = () => (
  <Icon>
    <path d="M20 6 9 17l-5-5" />
  </Icon>
);
const Close = () => (
  <Icon>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </Icon>
);

/**
 * The game screen inside the phone mockup, drawn like the app's Practice screen (header, card with
 * chart and tabs, the Detective button, RUG/RUN, the tab bar) from one recorded card. Step 1 swipes
 * the card to RUG; step 2 opens the answer sheet with Beagly peeking over it, as in the app.
 */
export function PhoneCard({
  card,
  reveal,
  step = 0,
  mode = "practice",
  loop = false,
}: {
  card: DisguisedCard;
  /** The answer sheet (step 2); left out, the screen has no sheet. */
  reveal?: Reveal;
  step?: CardStep;
  /** Which app screen: Practice (no wallet) or Quick (balance and stake chips, Quick tab on). */
  mode?: "practice" | "quick";
  /** Swipe RUG, then RUN, over and over (the CTA phone), instead of following `step`. */
  loop?: boolean;
}) {
  const areaId = useId();
  const f = card.features;
  const change = growth(f.price.price_change_pct);
  const drawdown = pct(f.price.drawdown_from_high_pct);
  const c = cardChart(f.chart);
  const quick = mode === "quick";

  return (
    <div className={styles.frame}>
      <div
        className={styles.screen}
        data-step={loop ? undefined : step}
        data-loop={loop || undefined}
      >
        <div className={styles.status} aria-hidden="true">
          <span>9:41</span>
          <span className={styles.bars}>
            <i />
            <i />
            <i />
            <i />
          </span>
        </div>

        <header className={styles.appHead}>
          <span className={styles.brand}>
            {/* biome-ignore lint/performance/noImgElement: small static SVG inside the mock screen */}
            <img src="/logo.svg" alt="" width={24} height={27} />
            Beagly
          </span>
          <span className={styles.howTo}>
            <Help />
            How to play
          </span>
        </header>

        {/* Quick: balance and stake. The balance is a demo player's (a mock: the landing has no
            wallet); the stake is card set 3's (the example card's set), 1 tUSDC per card on devnet
            (contract/CLAUDE.md, "Devnet state"). */}
        {quick && (
          <div className={styles.chips}>
            <span>
              <i>Balance</i>25.00 tUSDC
            </span>
            <span>
              <i>Stake</i>1.00 tUSDC
            </span>
          </div>
        )}

        <article className={styles.card}>
          <span className={styles.stamp} aria-hidden="true">
            RUG
          </span>
          {loop && (
            <span className={`${styles.stamp} ${styles.stampRun}`} aria-hidden="true">
              RUN
            </span>
          )}
          <header className={styles.cardHead}>
            <strong>{card.alias}</strong>
            <span className={styles.venue}>
              <span className={styles.venueIcon}>
                <Swap />
              </span>
              {f.venue}
            </span>
          </header>
          <p className={styles.caption}>Price, first 24 hours</p>
          <div className={styles.chartBox}>
            <svg
              className={styles.chart}
              viewBox="0 0 100 40"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={areaId} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor="#ffb547" stopOpacity="0.32" />
                  <stop offset="1" stopColor="#ffb547" stopOpacity="0" />
                </linearGradient>
              </defs>
              <line className={styles.launch} x1="0" x2="100" y1="4" y2="4" />
              <polygon points={c.area} fill={`url(#${areaId})`} />
              <polyline points={c.pts} />
            </svg>
            <span
              className={styles.dot}
              style={{ left: `${c.end.x}%`, top: `${(c.end.y / 40) * 100}%` }}
              aria-hidden="true"
            />
          </div>
          <div className={styles.axisRow}>
            <span>Launch</span>
            <span>24h</span>
          </div>
          <div className={styles.tabs} aria-hidden="true">
            <span data-on="true">Overview</span>
            <span>Volume</span>
            <span>Traders</span>
            <span>More</span>
          </div>
          <dl className={styles.big}>
            <div>
              <dt>Price over day 1</dt>
              <dd className={tone(change)}>{change}</dd>
              <p>Launch to hour 24</p>
            </div>
            <div>
              <dt>From day-1 high</dt>
              <dd className={tone(drawdown)}>{drawdown}</dd>
              <p>Below the day-1 peak</p>
            </div>
          </dl>
          <span className={styles.detective} aria-hidden="true">
            {/* biome-ignore lint/performance/noImgElement: small static SVG inside the mock screen */}
            <img src="/logo.svg" alt="" width={26} height={29} />
          </span>
        </article>

        <div className={styles.spacer} />

        <div className={styles.actions} aria-hidden="true">
          <span className={styles.rug}>RUG</span>
          <span className={styles.run}>RUN</span>
        </div>
        <p className={styles.hint}>
          {quick
            ? "Swipe the card left or right. Skip it at no cost."
            : "Swipe the card left or right. Scroll down to skip it."}
        </p>

        <nav className={styles.nav} aria-hidden="true">
          {quick ? (
            <>
              <span>
                <GradCap />
              </span>
              <span data-on="true">
                <Zap />
                Quick
              </span>
            </>
          ) : (
            <>
              <span data-on="true">
                <GradCap />
                Practice
              </span>
              <span>
                <Zap />
              </span>
            </>
          )}
          <span>
            <Swords />
          </span>
          <span>
            <User />
          </span>
        </nav>

        {/* Step 3: the answer sheet over a dimmed screen, Beagly peeking over its edge. */}
        {reveal && <AnswerSheet card={card} reveal={reveal} step={step} />}
      </div>
    </div>
  );
}

/** The answer sheet over the dimmed screen, Beagly peeking over its edge (as in the app). */
function AnswerSheet({
  card,
  reveal,
  step,
}: {
  card: DisguisedCard;
  reveal: Reveal;
  step: CardStep;
}) {
  const chart = revealChart(reveal);
  const missed = reveal.clues.missed[0];
  const rug = reveal.outcome === "RUG";
  // The mock call is RUG (step 1), so the call is right when the answer is RUG.
  const right = rug;
  return (
    <>
      <div className={styles.dim} aria-hidden="true" />
      <section className={styles.sheet} aria-hidden={step !== 2}>
        {/* biome-ignore lint/performance/noImgElement: decorative art inside the mock screen */}
        <img className={styles.peek} src="/modes/peek.webp" alt="" width={1000} height={750} />
        <div className={styles.panel}>
          <span className={styles.handle} />
          <div className={styles.sheetHead}>
            <strong>The answer</strong>
            <span className={styles.close}>
              <Close />
            </span>
          </div>
          <div className={styles.hero}>
            <span className={right ? styles.right : styles.wrong}>
              {right ? <Check /> : <Close />}
              {right ? "Right call" : "Not this time"}
            </span>
            <p className={`${styles.outcome} ${rug ? styles.outRug : styles.outRun}`}>
              {reveal.outcome}
            </p>
            <p className={styles.byDay}>by day 7</p>
            <p className={styles.identity}>
              {card.alias} was <strong>{reveal.identity.name}</strong>
              {showSymbol(reveal.identity.name, reveal.identity.symbol) && (
                <span> ${reveal.identity.symbol}</span>
              )}
            </p>
          </div>
          <div className={styles.answerChart}>
            <svg viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">
              <polyline className={styles.lineBefore} points={chart.before} />
              <polyline
                className={`${styles.lineAnswer} ${rug ? styles.ansRug : styles.ansRun}`}
                points={chart.answer}
              />
              <polyline className={styles.lineAfter} points={chart.after} />
              <line className={styles.mark} x1={chart.cardX} x2={chart.cardX} y1="0" y2="44" />
              <line className={styles.mark} x1={chart.d7X} x2={chart.d7X} y1="0" y2="44" />
            </svg>
            <div className={styles.axis}>
              <span style={{ left: `${chart.cardX}%` }}>Card</span>
              <span style={{ left: `${chart.d7X}%` }}>Day 7</span>
              <span className={styles.afterLabel} style={{ left: `${(chart.d7X + 100) / 2}%` }}>
                What came after
              </span>
            </div>
          </div>
          {missed && (
            <p className={styles.clue}>
              <span>Clue you missed</span>
              {missed.text}
            </p>
          )}
          <p className={styles.verified}>✓ Answer locked on Solana before the card was shown</p>
        </div>
      </section>
    </>
  );
}
