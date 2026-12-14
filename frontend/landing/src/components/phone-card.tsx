import type { ChartPoint, DisguisedCard, Reveal } from "@beagly/shared";
import styles from "./phone-card.module.css";

/** Which step of a round the screen shows: the card, the swipe, or the reveal. */
export type CardStep = 0 | 1 | 2;

const usd = (x: number | null) =>
  x === null
    ? "unknown"
    : x >= 1e6
      ? `$${(x / 1e6).toFixed(1)}M`
      : x >= 1e3
        ? `$${(x / 1e3).toFixed(1)}K`
        : `$${Math.round(x)}`;
const pct = (x: number | null, signed = true) =>
  x === null
    ? "unknown"
    : `${signed && x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(Math.abs(x) >= 100 ? 0 : 1)}%`;
const share = (x: number | null | undefined) => (x == null ? "unknown" : `${Math.round(x * 100)}%`);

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
  // Piecewise time axis: launch→card 0–12%, card→day 7 12–72% (the answer gets the room),
  // day 7→day 30 72–100%.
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
    // Start "after" at the day-7 point so the line is continuous.
    after: pts(lastAnswer ? [lastAnswer, ...r.chartAfter] : r.chartAfter),
    cardX: x(24),
    d7X: x(168),
  };
}

/** The game screen inside the phone mockup, built from one recorded card. */
export function PhoneCard({
  card,
  reveal,
  step,
}: {
  card: DisguisedCard;
  reveal: Reveal;
  step: CardStep;
}) {
  const f = card.features;
  const t = f.trades;
  // The same facts and wording as the card in the app (backend/src/actions/card-text.ts).
  const facts = [
    { label: "Price over day 1", value: pct(f.price.price_change_pct) },
    { label: "From day-1 high", value: pct(f.price.drawdown_from_high_pct) },
    { label: "Volume day 1", value: usd(f.volume.volume_usd) },
    {
      label: "Hours with trades",
      // The window is the launch hour plus 24 (up to 25 hourly candles).
      value:
        f.volume.active_hours === null
          ? "unknown"
          : `${f.volume.active_hours} of ${Math.max(25, f.volume.active_hours)}`,
    },
    { label: "Trades that sold", value: share(t?.sell_share) },
    {
      label: "Wallets trading",
      // A capped trade sample is a lower bound, shown with "+".
      value: t ? `${t.unique_wallets}${t.complete ? "" : "+"}` : "unknown",
    },
  ];
  const chart = revealChart(reveal);
  const missed = reveal.clues.missed[0];

  return (
    <div className={styles.frame}>
      <div className={styles.screen} data-step={step}>
        <div className={styles.top}>
          <span className={styles.mode}>Quick</span>
          <span className={styles.muted}>24h after launch</span>
        </div>

        <article className={styles.card}>
          <span className={styles.stamp} aria-hidden="true">
            RUG
          </span>
          <header className={styles.cardHead}>
            <strong>{card.alias}</strong>
            <span className={styles.chip}>{f.venue}</span>
          </header>
          <svg
            className={styles.chart}
            viewBox="0 0 100 40"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <polyline points={line(f.chart)} />
          </svg>
          <dl className={styles.facts}>
            {facts.map((x) => (
              <div key={x.label}>
                <dt>{x.label}</dt>
                <dd>{x.value}</dd>
              </div>
            ))}
          </dl>
        </article>

        <div className={styles.actions} aria-hidden="true">
          <span className={styles.rug}>← RUG</span>
          <span className={styles.run}>RUN →</span>
        </div>

        <section className={styles.reveal} aria-hidden={step !== 2}>
          <div className={styles.revealHead}>
            <span className={styles.outcome}>{reveal.outcome}</span>
            <span className={styles.muted}>by day 7</span>
          </div>
          <p className={styles.identity}>
            It was <strong>{reveal.identity.name}</strong> (${reveal.identity.symbol})
          </p>
          <div className={styles.answerChart}>
            <svg viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden="true">
              <polyline className={styles.lineBefore} points={chart.before} />
              <polyline className={styles.lineAnswer} points={chart.answer} />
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
            <p className={styles.source}>
              Source
              {/* biome-ignore lint/performance/noImgElement: tiny decorative logo inside the mock screen */}
              <img src="/brands/coingecko-api.svg" alt="CoinGecko API" width={1000} height={182} />
            </p>
          </div>
          {missed && (
            <p className={styles.clue}>
              <span>Clue you missed</span>
              {missed.text}
            </p>
          )}
          <p className={styles.verified}>✓ Answer locked on Solana before the card was shown</p>
        </section>
      </div>
    </div>
  );
}
