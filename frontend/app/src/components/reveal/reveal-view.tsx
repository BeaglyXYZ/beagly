"use client";

import type { DisguisedCard, Hint, Reveal, Source } from "@beagly/shared";
import { Check, Copy, ExternalLink, Layers, Lightbulb, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Attribution } from "@/components/attribution";
import { CARD_SURFACE } from "@/components/card/card-front";
import { useDevOption } from "@/components/dev/dev-option";
import { ShimmerButton } from "@/components/shimmer-button";
import { VerifiedPanel } from "@/components/verify/verified-panel";
import { share, shortAddr, tusdc, usd } from "@/lib/format";
import { RevealChart } from "./reveal-chart";

export interface RevealViewProps {
  /** The card front as it was played (same leaf). */
  card: DisguisedCard;
  reveal: Reveal;
  /** The player's call was right; null when there was no call (a skipped or missed card). */
  correct: boolean | null;
  /** Quick only: tUSDC won or lost on this card, base units (decimal string, signed). */
  pnl?: string | null;
  /** Shown as the main button ("Next card"). */
  onNext?: () => void;
  /** Show the CoinGecko attribution under the reveal. Practice turns it off (Axel, 14 Dec 2026). */
  attribution?: boolean;
}

const dateFmt = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const dateTimeFmt = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

/**
 * The reveal (issue #32): the chart plays to day 7 (the answer), then "what came after" to day 30
 * apart from it; right/wrong banner; the token is no longer disguised (name, symbol, CA with copy,
 * pool, launch date, GeckoTerminal links, coingecko.com only with a coin id); the lesson card
 * ("the clue you missed") from the Detective; the Verified on Solana panel. RUN means "survived
 * the first week", never "safe".
 */
export function RevealView(props: RevealViewProps) {
  const design = useDevOption("reveal", "new");
  return design === "old" ? <RevealOld {...props} /> : <RevealNew {...props} />;
}

function RevealOld({ card, reveal, correct, pnl, onNext, attribution = true }: RevealViewProps) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <section
      className="flex flex-col gap-4 transition-[opacity,translate] duration-500 ease-out motion-reduce:transition-none"
      style={{ opacity: shown ? 1 : 0, translate: shown ? "0 0" : "0 12px" }}
      aria-label={`Reveal of ${card.alias}`}
    >
      <Banner reveal={reveal} correct={correct} pnl={pnl} />

      <div className="rounded-3xl border border-line bg-surface-2 p-4">
        <RevealChart reveal={reveal} outcome={reveal.outcome} />
        {reveal.outcome === "RUN" && (
          <p className="mt-3 text-xs text-white/60">
            RUN means it survived its first week, not that it is safe.
          </p>
        )}
      </div>

      <Identity card={card} reveal={reveal} />
      <Lesson reveal={reveal} correct={correct} />
      <VerifiedPanel reveal={reveal} />
      <Sources sources={reveal.sources} />

      {onNext && (
        <button
          type="button"
          onClick={onNext}
          className="h-12 rounded-full bg-cream font-semibold text-ink transition-transform active:scale-[0.98] motion-reduce:transition-none"
        >
          Next card
        </button>
      )}
      {attribution && <Attribution />}
    </section>
  );
}

function Banner({
  reveal,
  correct,
  pnl,
}: {
  reveal: Reveal;
  correct: boolean | null;
  pnl?: string | null;
}) {
  const rug = reveal.outcome === "RUG";
  const verdict = correct === null ? "No call" : correct ? "Right call" : "Not this time";
  const pnlNum = pnl == null ? null : Number(pnl);
  return (
    <header
      className={`flex items-center justify-between gap-3 rounded-3xl border p-4 ${
        rug ? "border-rug/30 bg-rug/10" : "border-run/30 bg-run/10"
      }`}
    >
      <div>
        <p className="text-sm text-white/70">
          {correct !== null && (
            <span aria-hidden="true" className={correct ? "text-run" : "text-rug"}>
              {correct ? "✓ " : "✕ "}
            </span>
          )}
          {verdict}
        </p>
        <p className="text-2xl font-bold tracking-tight">
          <span className={rug ? "text-rug" : "text-run"}>{reveal.outcome}</span>
          <span className="text-white/80"> by day 7</span>
        </p>
      </div>
      {pnl != null && (
        <p
          className={`shrink-0 text-right text-lg font-semibold tabular-nums ${
            pnlNum !== null && pnlNum > 0
              ? "text-run"
              : pnlNum !== null && pnlNum < 0
                ? "text-rug"
                : "text-white/80"
          }`}
        >
          {tusdc(pnl, true)}
        </p>
      )}
    </header>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
      className="rounded-full bg-white/8 px-2.5 py-1 text-xs font-medium text-white/80 hover:bg-white/12"
      aria-label={`Copy ${label}`}
    >
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function Identity({ card, reveal }: { card: DisguisedCard; reveal: Reveal }) {
  const id = reveal.identity;
  const links = [
    { href: id.geckoterminalTokenUrl, text: "Token on GeckoTerminal" },
    { href: id.geckoterminalPoolUrl, text: "Pool on GeckoTerminal" },
    ...(id.coingeckoUrl ? [{ href: id.coingeckoUrl, text: "CoinGecko" }] : []),
  ];
  return (
    <section className="rounded-3xl border border-line bg-surface p-4">
      <h3 className="text-lg font-semibold leading-snug">
        <span className="text-white/60">{card.alias} was </span>
        {id.name} <span className="text-accent">(${id.symbol})</span>
      </h3>
      <dl className="mt-3 flex flex-col gap-2 text-sm">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-white/55">Contract address</dt>
          <dd className="m-0 flex items-center gap-2">
            <code className="text-white/85" title={id.mint}>
              {shortAddr(id.mint)}
            </code>
            <CopyButton value={id.mint} label="contract address" />
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-white/55">Pool</dt>
          <dd className="m-0">
            <code className="text-white/85" title={id.pool}>
              {shortAddr(id.pool)}
            </code>
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-white/55">Launched</dt>
          <dd className="m-0 text-white/85">{dateFmt.format(new Date(id.launchedAt * 1000))}</dd>
        </div>
      </dl>
      <ul className="mt-3 flex flex-wrap gap-2">
        {links.map((l) => (
          <li key={l.href}>
            <a
              href={l.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center rounded-full border border-line px-3 text-xs font-medium text-white/85 hover:bg-white/6"
            >
              {l.text} ↗
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HintStats({ hint }: { hint: Hint }) {
  return (
    <div className="mt-2 flex flex-col gap-1.5 text-xs">
      <Bar
        value={hint.bucketRugShare}
        label={`${share(hint.bucketRugShare)} of ${hint.bucketN.toLocaleString("en-US")} similar cards were RUG`}
        strong
      />
      <Bar
        value={hint.baseRugShare}
        label={`Base rate: ${share(hint.baseRugShare)} of all earlier cards were RUG`}
      />
    </div>
  );
}

function Bar({ value, label, strong = false }: { value: number; label: string; strong?: boolean }) {
  return (
    <div>
      <p className={strong ? "text-white/80" : "text-white/50"}>{label}</p>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/8">
        <div
          className={`h-full rounded-full ${strong ? "bg-rug" : "bg-white/30"}`}
          style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }}
        />
      </div>
    </div>
  );
}

function Lesson({ reveal, correct }: { reveal: Reveal; correct: boolean | null }) {
  const { missed, misleading } = reveal.clues;
  const hints = missed.length ? missed : misleading;
  const title = missed.length
    ? correct
      ? "The clue that pointed the right way"
      : "The clue you missed"
    : misleading.length
      ? "What looked right but misled"
      : "The clue you missed";
  return (
    <section className="rounded-3xl border border-accent/25 bg-accent/5 p-4">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-accent">{title}</h3>
      {hints.length === 0 ? (
        <p className="mt-2 text-sm text-white/70">
          The Detective found no clear clue on this card.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm leading-relaxed text-white/90">{hints[0]?.text}</p>
          {hints[0] && <HintStats hint={hints[0]} />}
          {hints.length > 1 && (
            <details className="group mt-3">
              <summary className="cursor-pointer list-none text-xs font-medium text-white/60 hover:text-white/85">
                {hints.length - 1} more {hints.length === 2 ? "clue" : "clues"}{" "}
                <span
                  aria-hidden="true"
                  className="inline-block transition-transform group-open:rotate-180 motion-reduce:transition-none"
                >
                  ▾
                </span>
              </summary>
              <ul className="mt-3 flex flex-col gap-4">
                {hints.slice(1).map((h) => (
                  <li key={h.feature}>
                    <p className="text-sm leading-relaxed text-white/80">{h.text}</p>
                    <HintStats hint={h} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function Sources({ sources }: { sources: Source[] }) {
  return (
    <details className="group rounded-2xl border border-line bg-surface p-4 text-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between font-semibold">
        Sources
        <span
          aria-hidden="true"
          className="text-white/50 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        >
          ▾
        </span>
      </summary>
      {sources.length === 0 ? (
        <p className="mt-3 text-white/60">No sources recorded.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {sources.map((s) => (
            <li key={`${s.part}-${s.endpoint}`}>
              <p className="text-white/80">{s.part.split(",").join(", ")}</p>
              <code className="block break-all text-xs text-white/55">{s.endpoint}</code>
              <p className="text-xs text-white/45">
                {s.fetchedAt === null
                  ? "time not recorded"
                  : `Fetched ${dateTimeFmt.format(new Date(s.fetchedAt * 1000))}`}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-white/45">From GeckoTerminal (CoinGecko API).</p>
    </details>
  );
}

/* ---------------------------------------------------------------------------------------------
 * The new design: a big result first, then why the rule called it, the clue, the token and the
 * proof. Sections are separated by space and thin lines instead of a box around each one.
 * ------------------------------------------------------------------------------------------ */

/** R6v1 (backend/src/data/rules.ts): RUG if day-7 price < 10% of the card's, or volume under
 * $100 on each of the last 3 days before day 7. Shown only for this rule version. */
const R6V1 = { version: "R6v1", priceFloor: 0.1, deadDays: 3, minDailyVolumeUsd: 100 };

function RevealNew({ card, reveal, correct, pnl, onNext, attribution = true }: RevealViewProps) {
  const rug = reveal.outcome === "RUG";
  return (
    <section aria-label={`Reveal of ${card.alias}`} className="flex flex-col gap-5">
      <Hero card={card} reveal={reveal} correct={correct} pnl={pnl} />

      <div className={`p-4 ${CARD_SURFACE}`}>
        <RevealChart reveal={reveal} outcome={reveal.outcome} />
        {!rug && (
          <p className="mt-3 text-[0.6875rem] text-white/45">
            RUN means it survived its first week, not that it is safe.
          </p>
        )}
      </div>

      {reveal.ruleVersion === R6V1.version && <WhyRule reveal={reveal} />}
      <Clue reveal={reveal} correct={correct} />
      <TokenDetails card={card} reveal={reveal} />
      <VerifiedPanel reveal={reveal} />
      <Sources sources={reveal.sources} />
      {attribution && <Attribution />}

      {onNext && (
        <ShimmerButton tone="accent" onClick={onNext} className="mt-1 h-12 w-full">
          <Layers size={17} strokeWidth={2.2} aria-hidden />
          Next card
        </ShimmerButton>
      )}
    </section>
  );
}

function Hero({
  card,
  reveal,
  correct,
  pnl,
}: {
  card: DisguisedCard;
  reveal: Reveal;
  correct: boolean | null;
  pnl?: string | null;
}) {
  const rug = reveal.outcome === "RUG";
  const id = reveal.identity;
  const pnlNum = pnl == null ? null : Number(pnl);
  return (
    <header className="flex flex-col items-center pt-1 text-center">
      <span
        className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold ${
          correct === null
            ? "bg-white/8 text-white/70"
            : correct
              ? "bg-run/15 text-run"
              : "bg-rug/15 text-rug"
        }`}
      >
        {correct !== null &&
          (correct ? (
            <Check size={14} strokeWidth={2.6} aria-hidden />
          ) : (
            <X size={14} strokeWidth={2.6} aria-hidden />
          ))}
        {correct === null ? "No call" : correct ? "Right call" : "Not this time"}
      </span>
      <p
        className={`mt-2 text-[4rem] leading-none font-black tracking-tight ${
          rug
            ? "text-rug [text-shadow:0_0_40px_rgb(255_93_93/0.45)]"
            : "text-run [text-shadow:0_0_40px_rgb(61_220_151/0.45)]"
        }`}
      >
        {reveal.outcome}
      </p>
      <p className="mt-1 text-sm text-white/55">by day 7</p>
      <p className="mt-3 text-[0.9375rem] text-white/60">
        {card.alias} was <span className="font-semibold text-white">{id.name}</span>{" "}
        <span className="text-accent">${id.symbol}</span>
      </p>
      {pnl != null && (
        <p
          className={`mt-2 text-lg font-semibold tabular-nums ${
            pnlNum !== null && pnlNum > 0
              ? "text-run"
              : pnlNum !== null && pnlNum < 0
                ? "text-rug"
                : "text-white/80"
          }`}
        >
          {tusdc(pnl, true)}
        </p>
      )}
    </header>
  );
}

/** The two numbers the rule looked at, each against its line. */
function WhyRule({ reveal }: { reveal: Reveal }) {
  const { priceRatio, dailyVolumesUsd } = reveal.ruleInputs;
  const priceHit = priceRatio !== null && priceRatio < R6V1.priceFloor;
  const vols = dailyVolumesUsd.slice(-R6V1.deadDays);
  const deadHit = vols.length === R6V1.deadDays && vols.every((v) => v < R6V1.minDailyVolumeUsd);
  const change = priceRatio === null ? null : (priceRatio - 1) * 100;
  return (
    <section>
      <h3 className="text-xs font-semibold tracking-wide text-white/50 uppercase">
        Why it was {reveal.outcome}
      </h3>
      <ul className="mt-2 flex flex-col divide-y divide-white/6 rounded-2xl bg-white/[0.035]">
        <RuleRow
          hit={priceHit}
          label="Price on day 7, against the card"
          value={
            change === null
              ? "—"
              : `${change > 0 ? "+" : change < 0 ? "−" : ""}${Math.abs(change).toFixed(Math.abs(change) >= 100 ? 0 : 1)}%`
          }
          line="RUG if it lost more than 90%"
        />
        <RuleRow
          hit={deadHit}
          label={`Volume, last ${R6V1.deadDays} days`}
          line={`The ${R6V1.deadDays} days before day 7. RUG if each was under ${usd(R6V1.minDailyVolumeUsd)}`}
          detail={
            <ol className="mt-2 grid grid-cols-3 gap-1.5">
              {(vols.length ? vols : [null, null, null]).map((v, i) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: fixed day slots
                  key={i}
                  className={`rounded-lg px-2 py-2 text-center ${
                    v !== null && v < R6V1.minDailyVolumeUsd ? "bg-rug/12" : "bg-white/[0.05]"
                  }`}
                >
                  <span className="block text-xs font-semibold tabular-nums">
                    {v === null ? "—" : usd(v)}
                  </span>
                </li>
              ))}
            </ol>
          }
        />
      </ul>
    </section>
  );
}

function RuleRow({
  hit,
  label,
  value,
  line,
  detail,
}: {
  hit: boolean;
  label: string;
  value?: string;
  line: string;
  detail?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span
        className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full ${
          hit ? "bg-rug/15 text-rug" : "bg-white/8 text-white/40"
        }`}
        aria-hidden
      >
        {hit ? <X size={13} strokeWidth={2.6} /> : <Check size={13} strokeWidth={2.6} />}
      </span>
      <span className="sr-only">
        {hit ? "Crossed the RUG line." : "Did not cross the RUG line."}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-white/85">{label}</p>
        <p className="text-[0.6875rem] text-white/45">{line}</p>
        {detail}
      </div>
      {value && <p className="shrink-0 text-right text-sm font-semibold tabular-nums">{value}</p>}
    </li>
  );
}

function Clue({ reveal, correct }: { reveal: Reveal; correct: boolean | null }) {
  const { missed, misleading } = reveal.clues;
  const hints = missed.length ? missed : misleading;
  const title = missed.length
    ? correct
      ? "The clue that pointed the right way"
      : "The clue you missed"
    : misleading.length
      ? "What looked right but misled"
      : "The clue you missed";
  const first = hints[0];
  return (
    <section className="rounded-3xl border border-accent/20 bg-[linear-gradient(180deg,rgb(255_181_71/0.08),rgb(255_181_71/0.02))] p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-accent">
        <Lightbulb size={16} aria-hidden />
        {title}
      </h3>
      {!first ? (
        <p className="mt-2 text-sm text-white/70">
          The Detective found no clear clue on this card.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm leading-relaxed text-white/90">{first.text}</p>
          <Compare hint={first} />
          {hints.length > 1 && (
            <details className="group mt-3">
              <summary className="cursor-pointer list-none text-xs font-medium text-white/55 hover:text-white/85">
                {hints.length - 1} more {hints.length === 2 ? "clue" : "clues"}
              </summary>
              <ul className="mt-3 flex flex-col gap-4">
                {hints.slice(1).map((h) => (
                  <li key={h.feature}>
                    <p className="text-sm leading-relaxed text-white/80">{h.text}</p>
                    <Compare hint={h} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

/** Similar cards against all cards: how often each turned out RUG. */
function Compare({ hint }: { hint: Hint }) {
  const rows = [
    {
      label: `Similar cards (${hint.bucketN.toLocaleString("en-US")})`,
      value: hint.bucketRugShare,
      bar: "bg-rug",
    },
    { label: "All earlier cards", value: hint.baseRugShare, bar: "bg-white/35" },
  ];
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1.5 text-xs">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="text-white/60">{r.label}</dt>
          <dd className="m-0 h-1.5 overflow-hidden rounded-full bg-white/8">
            <div
              className={`h-full rounded-full ${r.bar}`}
              style={{ width: `${Math.max(0, Math.min(1, r.value)) * 100}%` }}
            />
          </dd>
          <dd className="m-0 text-right font-semibold text-white/80 tabular-nums">
            {share(r.value)} RUG
          </dd>
        </div>
      ))}
    </dl>
  );
}

function TokenDetails({ card, reveal }: { card: DisguisedCard; reveal: Reveal }) {
  const id = reveal.identity;
  const links = [
    { href: id.geckoterminalTokenUrl, text: "Token" },
    { href: id.geckoterminalPoolUrl, text: "Pool" },
    ...(id.coingeckoUrl ? [{ href: id.coingeckoUrl, text: "CoinGecko" }] : []),
  ];
  return (
    <section aria-label={`${card.alias} details`}>
      <h3 className="text-xs font-semibold tracking-wide text-white/50 uppercase">The token</h3>
      <dl className="mt-2 flex flex-col divide-y divide-white/6 rounded-2xl bg-white/[0.035] text-sm">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <dt className="text-white/55">Contract address</dt>
          <dd className="m-0 flex items-center gap-2">
            <code className="text-white/85" title={id.mint}>
              {shortAddr(id.mint)}
            </code>
            <IconCopy value={id.mint} label="contract address" />
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <dt className="text-white/55">Pool</dt>
          <dd className="m-0 flex items-center gap-2">
            <code className="text-white/85" title={id.pool}>
              {shortAddr(id.pool)}
            </code>
            <IconCopy value={id.pool} label="pool address" />
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <dt className="text-white/55">Launched</dt>
          <dd className="m-0 text-white/85">{dateFmt.format(new Date(id.launchedAt * 1000))}</dd>
        </div>
      </dl>
      <ul className={`mt-2 grid gap-2 ${links.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
        {links.map((l) => (
          <li key={l.href}>
            <a
              href={l.href}
              target="_blank"
              rel="noreferrer"
              className="flex h-10 items-center justify-center gap-1.5 rounded-full border border-white/10 text-xs font-medium text-white/85 hover:bg-white/6"
            >
              {l.text} on GeckoTerminal
              <ExternalLink size={12} aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function IconCopy({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
      aria-label={copied ? "Copied" : `Copy ${label}`}
      className={`grid size-7 place-items-center rounded-full transition-colors ${
        copied ? "bg-run/15 text-run" : "bg-white/8 text-white/70 hover:text-white"
      }`}
    >
      {copied ? <Check size={13} strokeWidth={2.6} /> : <Copy size={13} />}
    </button>
  );
}
