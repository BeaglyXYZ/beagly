"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  ExternalLink,
  Gift,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AlertWhen } from "@/components/alert-dialog";
import { Attribution } from "@/components/attribution";
import { BottomSheet } from "@/components/bottom-sheet";
import { CardFront } from "@/components/card/card-front";
import { SwipeCard, type SwipeCardHandle } from "@/components/feed/swipe-card";
import { useReducedMotion } from "@/components/feed/use-reduced-motion";
import { IconCopy } from "@/components/reveal/reveal-view";
import { ShimmerButton } from "@/components/shimmer-button";
import { usePlayer } from "@/components/wallet/use-player";
import { WalletList } from "@/components/wallet/wallet-gate";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import { practiceNext } from "@/lib/api";
import {
  addDays,
  closesAt,
  type DailyCard,
  type DailyReveal,
  type DailySide,
  dailyCard,
  dailyReveal,
  isDay,
  localTime,
  NeedsSol,
  opensAt,
  readPick,
  type SavedPick,
  savePick,
  sendDailyPick,
  until,
  utcDay,
} from "@/lib/daily";
import { EXPLORER_CLUSTER, explorer } from "@/lib/env";
import { shortAddr, showSymbol } from "@/lib/format";
import { useLive } from "@/lib/use-live";

/**
 * The Daily Challenge (#37): today's card for everyone, the player's pick as a devnet memo, and
 * the answer of the last closed day (or the day in `?day=`, where the Blink's "Open Beagly" lands).
 */
export function DailyScreen() {
  const tick = useLive(30_000);
  // The UTC day is read after mount (and on every tick, so midnight rolls over): the clock may not
  // be read while the page prerenders.
  const [today, setToday] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` re-reads the clock
  useEffect(() => setToday(utcDay()), [tick]);
  // ?day= from a Blink or a share: a closed day shows its answer on top. Read after mount so the
  // server render and the first client render match.
  const [askedDay, setAskedDay] = useState<string | null>(null);
  useEffect(() => setAskedDay(new URLSearchParams(window.location.search).get("day")), []);
  const asked = today !== null && isDay(askedDay) && askedDay < today;

  const [card, setCard] = useState<DailyCard | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const shown = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` re-reads (a new day, a closed pick window)
  useEffect(() => {
    if (!today) return;
    let live = true;
    dailyCard()
      .then(async (c) => {
        // Dev only, ?nativecard=1: preview the drawn card with a real Practice card until the
        // backend sends today's card as data. Never in production.
        if (
          process.env.NODE_ENV === "development" &&
          !c.card &&
          !c.disabled &&
          new URLSearchParams(window.location.search).has("nativecard")
        )
          c = { ...c, card: (await practiceNext()).card };
        return c;
      })
      .then((c) => {
        if (!live) return;
        shown.current = true;
        setCard(c);
        setCardError(null);
      })
      // A failed background re-read keeps the card on screen, quietly.
      .catch((e) => live && !shown.current && setCardError((e as Error).message));
    return () => {
      live = false;
    };
  }, [tick, today]);

  return (
    // Fills the screen: the pick controls sit on the tab bar, the free space goes above them.
    <section className="flex flex-1 flex-col gap-3 px-4 pt-1 pb-2">
      {today === null ? (
        <div
          role="status"
          aria-label="Loading today's card"
          className="aspect-square animate-pulse rounded-3xl bg-white/[0.05] motion-reduce:animate-none"
        />
      ) : (
        <WeekDaily card={card} today={today} asked={asked ? (askedDay as string) : null} />
      )}
      <Attribution />
      <AlertWhen
        message={cardError && `Could not load today's card. ${cardError}`}
        action={{ label: "Try again", run: () => location.reload() }}
      />
    </section>
  );
}

/** Today's card and the pick. */
function Today({ card, day }: { card: DailyCard | null; day: string }) {
  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  const [saved, setSaved] = useState<SavedPick | null>(null);
  const [busy, setBusy] = useState<DailySide | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connect, setConnect] = useState(false);
  // Set when a pick came back player-paid and the wallet has no SOL (the backend sponsors by default).
  const [noSol, setNoSol] = useState(false);
  const [, setNow] = useState(0);

  useEffect(() => {
    setSaved(w.address ? readPick(w.address, day) : null);
  }, [w.address, day]);
  useEffect(() => {
    if (w.address) setConnect(false);
  }, [w.address]);
  // The countdowns move once a minute.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  /** The swipe (or a button) landed: record the pick. False brings the card back. */
  const pick = async (side: DailySide): Promise<boolean> => {
    if (!w.signer || !w.address) {
      setConnect(true);
      return false;
    }
    setBusy(side);
    setError(null);
    try {
      const signature = await sendDailyPick(w.signer, day, side, p.balances?.lamports ?? null);
      const s = { side, signature };
      savePick(w.address, day, s);
      setSaved(s);
      return true;
    } catch (e) {
      // Only when the backend did not sponsor the fee: the faucet note replaces the error.
      if (e instanceof NeedsSol) {
        setNoSol(true);
        return false;
      }
      const m = (e as Error).message;
      setError(/reject|declin|cancel/i.test(m) ? "You cancelled it in your wallet." : m);
      return false;
    } finally {
      setBusy(null);
    }
  };
  const swipe = useRef<SwipeCardHandle>(null);
  const still = useReducedMotion();
  // Buttons throw the card like a swipe; without a wallet they open the wallet list first.
  const press = (side: DailySide) => {
    if (!w.signer) setConnect(true);
    else swipe.current?.fling(side);
  };

  const open = card && !card.disabled;

  return (
    // Takes the free height: the card on top, the pick controls pushed down to the tab bar.
    <article data-swipe-scope className="flex flex-1 flex-col" aria-label="Today's card">
      {card === null ? (
        <div className="aspect-square animate-pulse rounded-3xl bg-white/[0.05] motion-reduce:animate-none" />
      ) : card.disabled ? (
        <p className="rounded-2xl bg-white/[0.04] p-4 text-sm text-white/65">
          {card.error?.message ?? "No Daily Challenge is open right now."}
        </p>
      ) : (
        (() => {
          const img = card.card ? (
            // The card as data: drawn like Practice and Quick (tabs, chart, tappable sources).
            <CardFront card={card.card} />
          ) : (
            // biome-ignore lint/performance/noImgElement: the card is drawn by the backend as a PNG
            <img
              src={card.icon}
              alt={card.description}
              width={1080}
              height={1080}
              draggable={false}
              // The image is the card itself: no box around it (no card in a card).
              className="aspect-square w-full rounded-3xl shadow-[0_18px_50px_rgb(0_0_0/0.55)] ring-1 ring-white/10"
            />
          );
          return (
            <div>
              {saved ? (
                // Picked: the card stays, stamped with the pick.
                <div className="relative">
                  {img}
                  <span
                    aria-hidden
                    className={`absolute top-6 right-5 -rotate-12 rounded-lg border-4 bg-ink/70 px-3 py-1 text-3xl font-black tracking-wider ${
                      saved.side === "RUG" ? "border-rug text-rug" : "border-run text-run"
                    }`}
                  >
                    {saved.side}
                  </span>
                </div>
              ) : (
                // Swipe like Practice and Quick: left RUG, right RUN.
                <SwipeCard
                  ref={swipe}
                  onSwipe={pick}
                  disabled={busy !== null}
                  reducedMotion={still}
                >
                  {img}
                </SwipeCard>
              )}
            </div>
          );
        })()
      )}

      {open && (
        <div className="mt-auto flex flex-col gap-3 pt-3">
          {saved ? (
            <Picked saved={saved} day={day} />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                {(["RUG", "RUN"] as const).map((side) => (
                  <ShimmerButton
                    key={side}
                    tone={side === "RUG" ? "rug" : "run"}
                    className="h-12 text-base disabled:opacity-50"
                    disabled={busy !== null}
                    onClick={() => press(side)}
                    aria-label={`Pick ${side}`}
                  >
                    {side}
                  </ShimmerButton>
                ))}
              </div>
              {noSol ? (
                <p className="rounded-xl bg-rug/[0.08] p-3 text-xs leading-relaxed text-white/70 ring-1 ring-rug/25">
                  Your wallet has no devnet SOL for the network fee. Get some free at{" "}
                  <a
                    href="https://faucet.solana.com"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-white underline underline-offset-2"
                  >
                    faucet.solana.com
                  </a>
                  .
                </p>
              ) : (
                <div className="flex flex-col gap-2" aria-live="polite">
                  {busy ? (
                    <p className="text-center text-xs font-semibold text-white/70">
                      Approve your {busy} pick in your wallet…
                    </p>
                  ) : (
                    // Which way is which: red arrow to the RUG side, green to the RUN side.
                    <p className="flex items-center justify-center gap-2 text-xs text-white/50">
                      <ArrowLeft size={14} className="text-rug" aria-hidden />
                      Swipe the card
                      <ArrowRight size={14} className="text-run" aria-hidden />
                    </p>
                  )}
                  <p
                    // Short screens (iPhone SE) drop this line so the page still fits without a scroll.
                    className={`justify-center gap-2 text-[0.6875rem] text-white/60 [@media(max-height:700px)]:hidden ${busy ? "hidden" : "flex"}`}
                  >
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-2.5 py-1 ring-1 ring-white/8">
                      <Gift size={12} className="text-accent" aria-hidden />
                      Free, no stake
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-2.5 py-1 ring-1 ring-white/8">
                      <Lock size={12} className="text-accent" aria-hidden />
                      Saved on Solana
                    </span>
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <AlertWhen message={error} />

      {connect && (
        <BottomSheet
          title="Connect a wallet"
          peek="/modes/quick.webp"
          peekRatio={1152 / 928}
          peekCut={0.56}
          peekWidth={150}
          peekFront={false}
          onClose={() => setConnect(false)}
        >
          <div className="flex flex-col gap-3 pt-1">
            <p className="text-sm text-white/60">
              Your pick is signed by your wallet, so anyone can see when you made it.
            </p>
            <WalletList />
          </div>
        </BottomSheet>
      )}
    </article>
  );
}

/** The pick is in: the side as a stamp, its memo on Explorer, when the answer opens. */
function Picked({ saved, day }: { saved: SavedPick; day: string }) {
  const rug = saved.side === "RUG";
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-white/[0.04] p-3.5">
      <span
        className={`-rotate-6 rounded-lg border-[3px] px-2.5 py-0.5 text-xl leading-none font-black tracking-widest ${
          rug ? "border-rug text-rug" : "border-run text-run"
        }`}
      >
        {saved.side}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Your pick is on Solana</p>
        <p className="text-xs text-white/55">
          The answer opens at {localTime(opensAt(day))}, in {until(opensAt(day))}.
        </p>
      </div>
      <a
        href={explorer("tx", saved.signature)}
        target="_blank"
        rel="noreferrer"
        aria-label={`Your pick on Solana Explorer (${EXPLORER_CLUSTER})`}
        className="grid size-8 shrink-0 place-items-center rounded-full text-white/60 transition-colors hover:bg-white/[0.08] hover:text-white"
      >
        <ExternalLink size={15} aria-hidden />
      </a>
    </div>
  );
}

/** A closed day's answer, read once; "none" when there was no challenge (or it failed). */
function useReveal(day: string | null) {
  const [data, setData] = useState<DailyReveal | null | "none">(null);
  useEffect(() => {
    if (!day) return;
    let live = true;
    setData(null);
    dailyReveal(day)
      .then((r) => live && setData(r))
      .catch(() => live && setData("none"));
    return () => {
      live = false;
    };
  }, [day]);
  return data;
}

/** The player's saved pick for a day, in this browser. */
function useMine(day: string | null) {
  const w = useBeaglyWallet();
  const [mine, setMine] = useState<SavedPick | null>(null);
  useEffect(() => {
    setMine(w.address && day ? readPick(w.address, day) : null);
  }, [w.address, day]);
  return mine;
}

function Stamp({ side, size = "md" }: { side: DailySide; size?: "sm" | "md" }) {
  return (
    <span
      className={`-rotate-6 rounded-lg font-black leading-none tracking-widest ${
        size === "sm" ? "border-2 px-1.5 py-0.5 text-sm" : "border-[3px] px-2.5 py-0.5 text-2xl"
      } ${side === "RUG" ? "border-rug text-rug" : "border-run text-run"}`}
    >
      {side}
    </span>
  );
}

/** Your pick against the answer, then the token, links, the check and the rule. */
function AnswerBody({ data, mine }: { data: DailyReveal; mine: SavedPick | null }) {
  const right = mine ? mine.side === data.outcome : null;
  const v = data.verification;
  const verified = v.rootMatches && v.leafMatches && (v.onchain?.matches ?? false);
  return (
    <>
      {mine && (
        <p
          className={`mx-4 mb-3 flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ${
            right ? "bg-run/12 text-run" : "bg-rug/12 text-rug"
          }`}
        >
          {right ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
          You picked {mine.side}. {right ? "Right call." : "Not this time."}
        </p>
      )}

      <dl className="flex flex-col divide-y divide-white/[0.06] border-t border-white/[0.06] text-xs">
        <Row label="Contract">
          <span className="font-mono text-white/80">{shortAddr(data.token.mint)}</span>
          <IconCopy value={data.token.mint} label="Copy the contract address" />
        </Row>
        <Row label="Launched">
          <span className="text-white/80">
            {new Date(data.token.launchedAt).toLocaleDateString([], {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </span>
        </Row>
        <Row label="GeckoTerminal">
          <Out href={data.links.geckoterminalToken}>Token</Out>
          <Out href={data.links.geckoterminalPool}>Pool</Out>
          {data.links.coingecko && <Out href={data.links.coingecko}>CoinGecko</Out>}
        </Row>
        <Row
          label={
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck size={13} className={verified ? "text-run" : "text-rug"} aria-hidden />
              Answer check
            </span>
          }
        >
          {v.onchain ? (
            <a
              href={explorer("address", v.onchain.address)}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex items-center gap-1 font-semibold ${verified ? "text-run" : "text-rug"}`}
            >
              {verified ? "Matches Solana" : "Does not match"}
              <ExternalLink size={12} aria-hidden />
            </a>
          ) : (
            <span className="text-white/50">—</span>
          )}
        </Row>
      </dl>
      <p className="border-t border-white/[0.06] px-4 py-2.5 text-[0.6875rem] leading-relaxed text-white/45">
        {data.rule}
      </p>
    </>
  );
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 py-1.5 pr-2.5 pl-4">
      <dt className="text-white/50">{label}</dt>
      <dd className="m-0 flex items-center gap-1">{children}</dd>
    </div>
  );
}

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 font-semibold text-white/80 transition-colors hover:bg-white/[0.1] hover:text-white"
    >
      {children}
      <ExternalLink size={11} aria-hidden />
    </a>
  );
}

const dailyNumber = (card: DailyCard | null) => card?.title.match(/#(\d+)/)?.[1] ?? null;

const weekday = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString([], { weekday: "short" });

function PastPanel({ day }: { day: string }) {
  const data = useReveal(day);
  const mine = useMine(day);
  if (data === null || data === "none")
    return (
      <div
        role="status"
        aria-label="Loading"
        className="h-48 animate-pulse motion-reduce:animate-none"
      />
    );
  return (
    <section aria-label={`Answer of Daily ${data.number}`}>
      <div className="flex items-center gap-3 p-4">
        <Stamp side={data.outcome} />
        <div className="min-w-0 flex-1">
          <p className="text-[0.6875rem] text-white/45">
            Daily {data.number}, {weekday(day)}
          </p>
          <p className="truncate text-base font-bold">
            {data.token.name}
            {showSymbol(data.token.name, data.token.symbol) && (
              <span className="font-medium text-white/55"> ${data.token.symbol}</span>
            )}
          </p>
        </div>
      </div>
      <AnswerBody data={data} mine={mine} />
    </section>
  );
}

/** The page badge and countdown, the last 7 days as a streak row of dots, then the chosen day. */
function WeekDaily({
  card,
  today,
  asked,
}: {
  card: DailyCard | null;
  today: string;
  asked: string | null;
}) {
  const days = [6, 5, 4, 3, 2, 1].map((k) => addDays(today, -k));
  const [picked, setPicked] = useState<string>(asked ?? today);
  const n = dailyNumber(card);
  const open = card && !card.disabled;
  return (
    <div className="flex flex-1 flex-col gap-3">
      {/* Same header as the other screens: the page badge left, a status chip right. */}
      <div className="flex items-center justify-between gap-2">
        <h1 className="rounded-full bg-accent/12 px-3 py-1 text-[0.6875rem] font-semibold tracking-[0.14em] text-accent uppercase ring-1 ring-accent/30">
          {picked === today
            ? `Daily${n ? ` #${n}` : ""}`
            : new Date(`${picked}T12:00:00Z`).toLocaleDateString([], { weekday: "long" })}
        </h1>
        {open && (
          // Same size as the badge beside it (padding, type size, weight).
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-3 py-1 text-[0.6875rem] font-semibold tracking-[0.04em] text-white/75 ring-1 ring-white/10">
            <Clock size={11} className="text-accent" aria-hidden />
            {until(closesAt(today))} left
          </span>
        )}
      </div>

      {/* The week: one dot a day on a thin line, today last. */}
      <ol className="relative grid grid-cols-7" aria-label="The last 7 days">
        <span aria-hidden className="absolute inset-x-[7%] top-4 h-px bg-white/12" />
        {days.map((d) => (
          <DayDot key={d} day={d} on={picked === d} onPick={() => setPicked(d)} />
        ))}
        <li className="relative flex justify-center">
          <button
            type="button"
            aria-pressed={picked === today}
            aria-label="Today"
            onClick={() => setPicked(today)}
            className="flex flex-col items-center gap-1"
          >
            <span className="relative grid size-8 place-items-center">
              <span
                aria-hidden
                className="absolute inset-0 rounded-full bg-accent/40 motion-safe:animate-ping"
              />
              <span
                className={`relative grid size-8 place-items-center rounded-full bg-accent text-base font-black text-ink ${
                  picked === today ? "ring-2 ring-white ring-offset-2 ring-offset-ink" : ""
                }`}
              >
                ?
              </span>
            </span>
            <span className="text-[0.625rem] font-semibold text-accent">Today</span>
          </button>
        </li>
      </ol>

      {picked === today ? <Today card={card} day={today} /> : <PastPanel day={picked} />}
    </div>
  );
}

/** A past day on the streak row: the answer's colour, your ✓ or ✗ inside, the weekday below. */
function DayDot({ day, on, onPick }: { day: string; on: boolean; onPick: () => void }) {
  const data = useReveal(day);
  const mine = useMine(day);
  const label = <span className="text-[0.625rem] text-white/40">{weekday(day)}</span>;
  if (data === "none")
    return (
      <li
        className="relative flex flex-col items-center gap-1"
        aria-label={`${weekday(day)}: no challenge`}
      >
        <span className="grid size-8 place-items-center">
          <span className="size-2 rounded-full bg-white/15" />
        </span>
        {label}
      </li>
    );
  const right = data && mine ? mine.side === data.outcome : null;
  const rug = data?.outcome === "RUG";
  return (
    <li className="relative flex justify-center">
      <button
        type="button"
        aria-pressed={on}
        disabled={data === null}
        onClick={onPick}
        aria-label={data ? `Daily ${data.number}, ${weekday(day)}: ${data.outcome}` : "Loading"}
        className="flex flex-col items-center gap-1"
      >
        <span
          className={`grid size-8 place-items-center rounded-full text-[0.625rem] font-black transition-shadow motion-reduce:transition-none ${
            data === null
              ? "animate-pulse bg-white/10 motion-reduce:animate-none"
              : rug
                ? "bg-rug/25 text-rug ring-1 ring-rug/60"
                : "bg-run/25 text-run ring-1 ring-run/60"
          } ${on ? "ring-2 ring-white ring-offset-2 ring-offset-ink" : ""}`}
        >
          {right === null ? (
            data ? (
              data.outcome
            ) : null
          ) : right ? (
            <Check size={16} strokeWidth={3} aria-hidden />
          ) : (
            <X size={16} strokeWidth={3} aria-hidden />
          )}
        </span>
        {label}
      </button>
    </li>
  );
}
