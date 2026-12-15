"use client";

import type {
  LeaderboardMode,
  LeaderboardResponse,
  LeaderboardRow,
  ProgressResponse,
  ProgressStats,
} from "@beagly/shared";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Crown, Flame, Share2, Swords, Target, Trophy, Wallet, Zap } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AlertWhen } from "@/components/alert-dialog";
import { CARD_SURFACE } from "@/components/card/card-front";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import { leaderboard, progress } from "@/lib/api";
import { shortAddr, tusdc } from "@/lib/format";
import { errorText } from "@/lib/solana/relay";
import { useLive } from "@/lib/use-live";

type Period = "day" | "all";

const MODES: { id: LeaderboardMode; label: string }[] = [
  { id: "all", label: "All" },
  { id: "quick", label: "Quick" },
  { id: "royale", label: "Royale" },
];

/** Accuracy 0..1 as a whole percent; "—" with no calls (unknown is never 0). */
const accuracy = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const pnlTone = (pnl: string) =>
  Number(pnl) > 0 ? "text-run" : Number(pnl) < 0 ? "text-rug" : "text-white/80";
const clock = (secs: number) =>
  new Date(secs * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });

/**
 * /ranks (#37): the player's progress (streak, accuracy, points, PnL, rank, share to X) over the
 * leaderboard (today or all time; all modes, Quick or Battle Royale). Only devnet results are
 * counted: Quick and Royale predictions and Royale prizes. Practice is not stored.
 */
export function RanksScreen() {
  const w = useBeaglyWallet();
  // Dev only: /ranks?as=<wallet> previews another player's view (public, read-only data).
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    setPreview(new URLSearchParams(window.location.search).get("as"));
  }, []);
  const me = preview ?? (w.connected ? w.address : null);

  return (
    <div className="flex flex-col gap-4 px-4 pt-1 pb-6">
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-full bg-accent/12 px-3 py-1 text-[0.6875rem] font-semibold tracking-[0.14em] text-accent uppercase ring-1 ring-accent/30">
          Ranks
        </span>
        {me ? (
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 text-xs">
            <span aria-hidden className="size-1.5 rounded-full bg-run" />
            <span className="text-white/60">{preview ? "Preview" : w.walletName}</span>
            <span className="font-mono text-white/85">{shortAddr(me)}</span>
          </span>
        ) : (
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 text-xs text-white/55">
            <span aria-hidden className="size-1.5 rounded-full bg-white/30" />
            Not connected
          </span>
        )}
      </div>

      {!w.ready && !preview ? (
        <div aria-hidden className={`h-[236px] motion-safe:animate-pulse ${CARD_SURFACE}`} />
      ) : me ? (
        <ProgressCard wallet={me} />
      ) : (
        <ConnectCard />
      )}

      <Leaderboard me={me} />
    </div>
  );
}

// ---------- Your progress ----------

function ProgressCard({ wallet }: { wallet: string }) {
  const [data, setData] = useState<ProgressResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setTick] = useState(0);
  const tick = useLive(5_000);
  const shown = data !== null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` (live) and `retry` re-read
  useEffect(() => {
    let live = true;
    progress(wallet)
      .then((r) => {
        if (!live) return;
        setData(r);
        setError(null);
      })
      // A failed background read keeps the card on screen; only the first read reports.
      .catch((e) => live && !shown && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [wallet, tick, retry]);

  if (!data)
    return (
      <>
        <div aria-hidden className={`h-[236px] motion-safe:animate-pulse ${CARD_SURFACE}`} />
        <AlertWhen
          message={error}
          title="Progress did not load"
          action={{ label: "Try again", run: () => setTick((t) => t + 1) }}
        />
      </>
    );

  const all = data.allTime;
  if (all.predictions === 0) return <NoCalls />;

  return <DetectiveFile data={data} />;
}

/**
 * The player's progress as one card, a detective's file: the badge on top (rank, points, PnL,
 * Beagly), then the streak as a row of flames, right against wrong as one bar, and each mode and
 * today as plain columns. Numbers count up and bars fill once with GSAP (skipped for
 * prefers-reduced-motion).
 */
function DetectiveFile({ data }: { data: ProgressResponse }) {
  const scope = useRef<HTMLElement>(null);
  const all = data.allTime;
  const wrong = all.predictions - all.correct;
  const best = Math.max(data.streak.best, data.streak.current, 1);
  // One flame per right call up to the best streak (at most 10 drawn).
  const flames = Math.min(best, 10);
  const lit = Math.round((data.streak.current / best) * flames);

  useGSAP(
    () => {
      if (still()) return;
      gsap.from("[data-count]", {
        textContent: 0,
        duration: 0.9,
        ease: "power2.out",
        snap: { textContent: 1 },
        stagger: 0.08,
      });
      gsap.from("[data-fill]", {
        scaleX: 0,
        transformOrigin: "0 50%",
        duration: 0.8,
        ease: "power3.out",
        stagger: 0.06,
      });
      gsap.from("[data-flame]", {
        scale: 0.4,
        autoAlpha: 0,
        duration: 0.35,
        ease: "back.out(2.2)",
        stagger: 0.04,
      });
      gsap.from("[data-mascot]", { y: 24, autoAlpha: 0, duration: 0.6, ease: "power3.out" });
    },
    { scope, dependencies: [data.wallet] },
  );

  return (
    <section ref={scope} aria-label="Your progress" className={`overflow-hidden ${CARD_SURFACE}`}>
      {/* The badge: rank, points and PnL, with Beagly. */}
      <div className="relative isolate h-[150px] overflow-hidden bg-[linear-gradient(135deg,#3a2a12_0%,#1f1710_50%,transparent_100%)] p-4">
        <span
          aria-hidden
          className="absolute inset-0 -z-10 opacity-[0.07] [background:repeating-linear-gradient(135deg,#fff_0_1px,transparent_1px_14px)]"
        />
        <span
          aria-hidden
          className="absolute -top-16 -left-10 -z-10 size-56 rounded-full bg-accent/25 blur-3xl"
        />
        {/* biome-ignore lint/performance/noImgElement: static mascot art */}
        <img
          data-mascot
          src="/modes/idle.webp"
          alt=""
          width={936}
          height={1152}
          className="pointer-events-none absolute -right-2 -bottom-16 w-[140px] drop-shadow-[0_12px_24px_rgb(0_0_0/0.6)]"
        />
        <p className="text-[0.625rem] font-semibold tracking-[0.2em] text-accent/90 uppercase">
          Detective file
        </p>
        <div className="mt-2 flex items-end gap-2">
          {data.rank !== null ? (
            <p className="text-[3.25rem] leading-[0.85] font-black tracking-tight text-white [text-shadow:0_0_32px_rgb(255_181_71/0.35)]">
              #<span data-count>{data.rank}</span>
            </p>
          ) : (
            <p className="text-3xl leading-none font-black text-white/70">Unranked</p>
          )}
          <p className="pb-1 text-xs leading-tight text-white/55">
            all-time
            <br />
            rank
          </p>
        </div>
        <div className="mt-3 flex gap-1.5">
          <span className="inline-flex h-7 items-center gap-1 rounded-full bg-black/35 px-2.5 text-xs font-semibold ring-1 ring-white/10 backdrop-blur">
            <Trophy size={12} className="text-accent" aria-hidden />
            <span data-count>{all.points}</span> pts
          </span>
          <span
            className={`inline-flex h-7 items-center rounded-full bg-black/35 px-2.5 text-xs font-semibold tabular-nums ring-1 ring-white/10 backdrop-blur ${pnlTone(all.pnl)}`}
          >
            {tusdc(all.pnl, true)}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-4 border-t border-white/[0.08] p-4">
        {/* Streak: the number, then one flame per right call up to the best. */}
        <div>
          <div className="flex items-baseline justify-between">
            <p className="text-sm">
              <span
                className={`text-xl font-black tabular-nums ${data.streak.current > 0 ? "text-accent" : ""}`}
              >
                <span data-count>{data.streak.current}</span>
              </span>{" "}
              <span className="text-white/55">right in a row</span>
            </p>
            <p className="text-xs text-white/45">Best {data.streak.best}</p>
          </div>
          <div className="mt-2 flex gap-1">
            {Array.from({ length: flames }, (_, i) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed row of flames
                key={i}
                data-flame
                className={`grid h-6 flex-1 place-items-center rounded-md ${
                  i < lit
                    ? "bg-accent/20 text-accent shadow-[0_0_12px_rgb(255_181_71/0.35)]"
                    : "bg-white/[0.04] text-white/20"
                }`}
              >
                <Flame size={13} strokeWidth={2.2} aria-hidden />
              </span>
            ))}
          </div>
        </div>

        {/* Right against wrong, as one bar. */}
        <div>
          <div className="flex items-baseline justify-between">
            <p className="text-sm">
              <span className="text-xl font-black tabular-nums">
                <span data-count>{Math.round((all.accuracy ?? 0) * 100)}</span>%
              </span>{" "}
              <span className="text-white/55">right</span>
            </p>
            <p className="text-xs tabular-nums">
              <span className="text-run">{all.correct} right</span>
              <span className="text-white/30"> / </span>
              <span className="text-rug">{wrong} wrong</span>
            </p>
          </div>
          <div className="mt-2 flex h-2 gap-0.5 overflow-hidden rounded-full bg-white/[0.05]">
            {all.correct > 0 && (
              <span
                data-fill
                className="rounded-full bg-run shadow-[0_0_10px_rgb(61_220_151/0.5)]"
                style={{ flexGrow: all.correct }}
              />
            )}
            {wrong > 0 && (
              <span data-fill className="rounded-full bg-rug/80" style={{ flexGrow: wrong }} />
            )}
          </div>
        </div>

        {/* Each mode and today, as plain columns. */}
        <dl className="grid grid-cols-3 divide-x divide-white/[0.08] border-t border-white/[0.08] pt-3.5">
          <Column
            icon={<Zap size={13} strokeWidth={2.4} aria-hidden />}
            tone="text-accent"
            name="Quick"
            stats={data.modes.quick}
          />
          <Column
            icon={<Swords size={13} strokeWidth={2.4} aria-hidden />}
            tone="text-[#c4b5fd]"
            name="Royale"
            stats={data.modes.royale}
          />
          <Column
            icon={<Target size={13} strokeWidth={2.4} aria-hidden />}
            tone="text-white/70"
            name="Today"
            stats={data.today}
          />
        </dl>
        {data.rooms.played > 0 && (
          <p className="-mt-2 text-[0.6875rem] text-white/45">
            {data.rooms.won} of {data.rooms.played} Battle Royale rooms won
          </p>
        )}

        <ShareButton data={data} />
      </div>
    </section>
  );
}

function Column({
  icon,
  tone,
  name,
  stats,
}: {
  icon: ReactNode;
  tone: string;
  name: string;
  stats: ProgressStats;
}) {
  const none = stats.predictions === 0;
  return (
    <div className="px-3 first:pl-0 last:pr-0">
      <dt className={`flex items-center gap-1 text-[0.6875rem] font-semibold ${tone}`}>
        {icon}
        {name}
      </dt>
      <dd className="m-0 mt-1">
        <span className="block text-lg leading-tight font-black tabular-nums">
          {none ? "—" : `${stats.correct}/${stats.predictions}`}
        </span>
        <span className={`block text-[0.6875rem] font-semibold tabular-nums ${pnlTone(stats.pnl)}`}>
          {none ? "No calls" : tusdc(stats.pnl, true).replace(" tUSDC", "")}
        </span>
      </dd>
    </div>
  );
}

/**
 * Share to X: only the player's own totals (streak, accuracy, calls), never a card or an answer, so
 * nothing still open in a deck leaks.
 */
function ShareButton({ data }: { data: ProgressResponse }) {
  const share = () => {
    const a = data.allTime;
    const lines = [
      data.streak.best > 1
        ? `My best streak on Beagly: ${data.streak.best} right calls in a row.`
        : "I'm calling RUG or RUN on real Solana tokens with Beagly.",
      `${accuracy(a.accuracy)} right over ${a.predictions} calls${data.rank !== null ? `, rank #${data.rank}` : ""}.`,
      "Can you spot the rugs?",
    ];
    const url = new URL("https://x.com/intent/post");
    url.searchParams.set("text", lines.join("\n"));
    url.searchParams.set("url", window.location.origin);
    window.open(url.toString(), "_blank", "noopener,noreferrer");
  };
  return (
    <button
      type="button"
      onClick={share}
      className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-accent text-sm font-semibold text-ink shadow-[0_10px_28px_-8px_rgb(255_181_71/0.6)] transition-transform active:scale-[0.98] motion-reduce:transition-none"
    >
      <Share2 size={16} aria-hidden />
      Share your file on X
    </button>
  );
}

function NoCalls() {
  return (
    <section
      aria-label="Your progress"
      className={`flex flex-col items-center gap-3 px-6 py-7 text-center ${CARD_SURFACE}`}
    >
      <span className="grid size-12 place-items-center rounded-2xl bg-white/[0.05] text-white/50 ring-1 ring-white/10">
        <Flame size={24} aria-hidden />
      </span>
      <h2 className="text-lg font-semibold">No calls recorded yet</h2>
      <p className="max-w-xs text-sm text-white/55">
        Your streak, accuracy and rank start with your first call in Quick or Battle Royale.
        Practice is not counted.
      </p>
      <Link
        href="/quick"
        className="mt-1 inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-ink transition-transform active:scale-[0.98] motion-reduce:transition-none"
      >
        <Zap size={16} aria-hidden />
        Play Quick
      </Link>
    </section>
  );
}

function ConnectCard() {
  return (
    <section aria-label="Your progress" className={`flex items-center gap-3 p-4 ${CARD_SURFACE}`}>
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent/12 text-accent ring-1 ring-accent/30">
        <Flame size={22} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold">Track your streak</h2>
        <p className="text-xs text-white/55">Connect a wallet to see your progress and rank.</p>
      </div>
      <Link
        href="/profile"
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3.5 text-xs font-semibold text-ink active:scale-[0.98]"
      >
        <Wallet size={14} aria-hidden />
        Connect
      </Link>
    </section>
  );
}

// ---------- Leaderboard ----------

function Leaderboard({ me }: { me: string | null }) {
  const [period, setPeriod] = useState<Period>("day");
  const [mode, setMode] = useState<LeaderboardMode>("all");
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const live = useLive(5_000);
  const key = `${period}:${mode}`;
  const shown = data && `${data.period}:${data.mode}` === key ? data : null;
  const list = useRef<HTMLOListElement>(null);

  // The rows rise in one after another when the period or mode changes (not on the 30 s refresh).
  useGSAP(
    () => {
      if (!list.current || still()) return;
      gsap.from(list.current.children, {
        autoAlpha: 0,
        y: 10,
        duration: 0.35,
        ease: "power2.out",
        stagger: 0.04,
      });
    },
    { dependencies: [shown ? key : null] },
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `live` (every 5 s) and `tick` (retry) re-read
  useEffect(() => {
    let alive = true;
    leaderboard(period, mode)
      .then((r) => {
        if (!alive) return;
        setData(r);
        setError(null);
      })
      // A failed background read keeps the list on screen; only the first read reports.
      .catch((e) => alive && !shown && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [period, mode, tick, live]);

  return (
    <section aria-labelledby="board-title" className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-2">
        <h2 id="board-title" className="text-lg font-semibold tracking-tight">
          Leaderboard
        </h2>
        {shown && (
          <span className="text-[0.6875rem] text-white/40">Updated {clock(shown.updatedAt)}</span>
        )}
      </div>

      {/* Period and mode, each with a pill that slides to the chosen tab (GSAP). */}
      <div className="flex items-center justify-between gap-2">
        <Segmented
          label="Period"
          tone="neutral"
          value={period}
          onChange={setPeriod}
          options={[
            { id: "day", label: "Today" },
            { id: "all", label: "All time" },
          ]}
        />
        <Segmented label="Mode" tone="accent" value={mode} onChange={setMode} options={MODES} />
      </div>

      {!shown ? (
        <ul aria-hidden className={`flex flex-col divide-y divide-white/[0.06] ${CARD_SURFACE}`}>
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-3">
              <span className="size-8 rounded-full bg-white/[0.06] motion-safe:animate-pulse" />
              <span className="h-3 w-28 rounded-full bg-white/[0.06] motion-safe:animate-pulse" />
            </li>
          ))}
        </ul>
      ) : shown.rows.length === 0 ? (
        <div className={`flex flex-col items-center gap-2 px-6 py-8 text-center ${CARD_SURFACE}`}>
          <Trophy size={26} className="text-white/35" aria-hidden />
          <p className="font-semibold">
            {period === "day" ? "No calls recorded today yet" : "No calls recorded yet"}
          </p>
          <p className="max-w-xs text-sm text-white/50">
            Make the first call in Quick or Battle Royale and take the top spot.
          </p>
        </div>
      ) : (
        <ol
          ref={list}
          className={`flex flex-col divide-y divide-white/[0.06] overflow-hidden ${CARD_SURFACE}`}
        >
          {shown.rows.map((r) => (
            <Row key={r.wallet} row={r} you={r.wallet === me} />
          ))}
        </ol>
      )}

      <p className="text-[0.6875rem] text-white/40">
        One point per right call in Quick or Battle Royale, ranked by points, then PnL. Devnet tUSDC
        only. Practice is not counted.
        {period === "day" && " Today runs in UTC."}
      </p>

      <AlertWhen
        message={error}
        title="The leaderboard did not load"
        action={{ label: "Try again", run: () => setTick((t) => t + 1) }}
      />
    </section>
  );
}

const MEDAL = [
  "bg-[linear-gradient(135deg,#ffe08a,#e0a52e)] text-[#2a1d05] shadow-[0_0_18px_rgb(255_200_80/0.45)]",
  "bg-[linear-gradient(135deg,#f1f1f4,#a9adb8)] text-[#1b1c20]",
  "bg-[linear-gradient(135deg,#f0b88a,#b0693a)] text-[#2a1408]",
];

function Row({ row, you }: { row: LeaderboardRow; you: boolean }) {
  const medal = MEDAL[row.rank - 1];
  return (
    <li
      className={`flex items-center gap-3 px-4 py-3 ${you ? "bg-accent/[0.08] shadow-[inset_3px_0_0_var(--color-accent)]" : ""}`}
    >
      <span
        className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums ${
          medal ?? "bg-white/[0.06] text-white/70"
        }`}
      >
        {row.rank === 1 ? <Crown size={15} strokeWidth={2.4} aria-label="1" /> : row.rank}
      </span>
      <Avatar wallet={row.wallet} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-sm">
          <span className="truncate font-mono">{shortAddr(row.wallet)}</span>
          {you && (
            <span className="rounded-full bg-accent px-1.5 py-px text-[0.625rem] font-bold text-ink">
              You
            </span>
          )}
        </p>
        <p className="text-[0.6875rem] text-white/45">
          {row.correct} of {row.predictions} right, {accuracy(row.accuracy)}
        </p>
      </div>
      <div className="text-right">
        <p className="text-sm font-bold tabular-nums">
          {row.points} <span className="text-[0.6875rem] font-medium text-white/45">pts</span>
        </p>
        <p className={`text-[0.6875rem] font-medium tabular-nums ${pnlTone(row.pnl)}`}>
          {tusdc(row.pnl, true)}
        </p>
      </div>
    </li>
  );
}

/** A small gradient dot made from the wallet address, so rows are easy to tell apart. */
function Avatar({ wallet }: { wallet: string }) {
  let h = 0;
  for (const ch of wallet) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const a = h % 360;
  const b = (a + 60 + ((h >> 9) % 120)) % 360;
  return (
    <span
      aria-hidden
      className="size-8 shrink-0 rounded-full ring-1 ring-white/15"
      style={{ background: `linear-gradient(135deg, hsl(${a} 70% 60%), hsl(${b} 65% 42%))` }}
    />
  );
}

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Tabs with one pill behind them that slides (and settles) to the chosen tab with GSAP. The pill
 * is placed without motion on first paint, on resize, and for prefers-reduced-motion.
 */
function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  tone,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  tone: "neutral" | "accent";
}) {
  const scope = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);

  const target = () => {
    const el = scope.current?.querySelector<HTMLElement>(`[data-id="${value}"]`);
    return el
      ? { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }
      : null;
  };

  useGSAP(
    () => {
      const to = target();
      if (!to || !pill.current) return;
      // Not placed yet (first paint, or after a revert): no width yet, so set it without motion.
      if (pill.current.offsetWidth === 0 || still()) {
        gsap.set(pill.current, { ...to, autoAlpha: 1 });
        return;
      }
      gsap
        .timeline()
        .to(pill.current, { ...to, duration: 0.5, ease: "back.out(1.4)" })
        .fromTo(
          pill.current,
          { scaleY: 0.86 },
          { scaleY: 1, duration: 0.35, ease: "power2.out" },
          0,
        );
    },
    { scope, dependencies: [value] },
  );

  // Widths change when the font loads or the screen resizes: re-place the pill without motion.
  useEffect(() => {
    const box = scope.current;
    if (!box) return;
    const ro = new ResizeObserver(() => {
      const to = target();
      if (to && pill.current) gsap.set(pill.current, { ...to, autoAlpha: 1 });
    });
    ro.observe(box);
    return () => ro.disconnect();
  });

  const { contextSafe } = useGSAP({ scope });
  const press = contextSafe((el: HTMLElement) => {
    if (still()) return;
    gsap.fromTo(el, { scale: 0.92 }, { scale: 1, duration: 0.4, ease: "back.out(2.4)" });
  });

  const neutral = tone === "neutral";
  return (
    <div
      ref={scope}
      role="tablist"
      aria-label={label}
      className={`relative flex rounded-full ${neutral ? "bg-white/[0.05] p-1 ring-1 ring-white/[0.06]" : "gap-1"}`}
    >
      <span
        ref={pill}
        aria-hidden
        className={`invisible absolute top-0 left-0 rounded-full ${
          neutral
            ? "bg-white/12 shadow-[inset_0_1px_0_rgb(255_255_255/0.1),0_4px_12px_rgb(0_0_0/0.35)]"
            : "bg-accent/15 shadow-[0_0_16px_rgb(255_181_71/0.25)] ring-1 ring-accent/40"
        }`}
      />
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            data-id={o.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={(e) => {
              press(e.currentTarget);
              onChange(o.id);
            }}
            className={`relative h-8 rounded-full text-xs transition-colors duration-300 motion-reduce:transition-none ${
              neutral
                ? `px-3.5 font-semibold ${on ? "text-white" : "text-white/55 hover:text-white/80"}`
                : `px-2.5 font-medium ring-1 ${on ? "text-accent ring-transparent" : "text-white/55 ring-white/10 hover:text-white/80"}`
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
