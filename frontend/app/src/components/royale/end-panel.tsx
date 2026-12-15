"use client";

import type { RoomPlayer, RoomState } from "@beagly/shared";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import Link from "next/link";
import { useRef } from "react";
import { shortAddr, tusdc, UNKNOWN } from "@/lib/format";
import { reducedMotion } from "@/lib/prefs";

type Props = { room: RoomState; me: RoomPlayer | null; feeBps: number | null };

const TONE = {
  won: {
    stamp: "WINNER",
    text: "text-run",
    border: "border-run",
    glow: "rgb(40 230 150 / 0.32)",
    mascot: "/modes/quick.webp",
  },
  out: {
    stamp: "OUT",
    text: "text-rug",
    border: "border-rug",
    glow: "rgb(255 77 77 / 0.28)",
    mascot: "/modes/royale.webp",
  },
  draw: {
    stamp: "DRAW",
    text: "text-accent",
    border: "border-accent",
    glow: "rgb(255 181 71 / 0.26)",
    mascot: "/modes/idle.webp",
  },
  watch: {
    stamp: "FINISHED",
    text: "text-accent",
    border: "border-accent",
    glow: "rgb(255 181 71 / 0.26)",
    mascot: "/modes/royale.webp",
  },
} as const;

/** Why the room stopped where it did: one survivor ends it early (the program's rule). */
function endedWhy(room: RoomState, survivors: number): string {
  if (room.round >= room.roundsMax) return `All ${room.roundsMax} rounds played`;
  if (survivors === 1) return `Ended at round ${room.round} of ${room.roundsMax}: one player left`;
  return `Ended at round ${room.round} of ${room.roundsMax}`;
}

const name = (pl: RoomPlayer) => shortAddr(pl.wallet ?? pl.playerAccount);

/** tUSDC base units as a BigInt; null when missing or not a whole number, so it shows as "—". */
function units(base: string | null | undefined): bigint | null {
  return base != null && /^\d+$/.test(base) ? BigInt(base) : null;
}

const amount = (u: bigint | null, sign = false) =>
  u === null ? UNKNOWN : tusdc(u.toString(), sign);

/** The share against the entry, in words: "+4.70 tUSDC more than your entry." */
function netLine(net: bigint | null): string {
  if (net === null) return "";
  if (net > 0n) return `${amount(net, true)} more than your entry.`;
  if (net < 0n) return `${amount(-net)} less than your entry.`;
  return "The same as your entry.";
}

/**
 * The end of a Battle Royale room as a full screen: Beagly, a stamp (WINNER, OUT, DRAW when
 * nobody was knocked out, or FINISHED for someone watching), the prize, how far the room went,
 * and who was left standing.
 */
export function RoomEnd({ room, me, feeBps }: Props) {
  const scope = useRef<HTMLDivElement>(null);
  const winners = room.players.filter((pl) => pl.alive);
  const share = units(room.share);
  const entry = units(room.entry);
  const net = share !== null && entry !== null ? share - entry : null;
  const everyoneIn = room.players.length > 1 && winners.length === room.players.length;
  // A draw, as the server counts it (a room is won only when the payout beats the entry):
  // several players left who each get no more than their entry back. When the amounts cannot
  // be read, a room where nobody was knocked out is still a draw.
  const draw = winners.length > 1 && (net !== null ? net <= 0n : everyoneIn);
  const kind = me && !me.alive ? "out" : draw ? "draw" : me ? "won" : "watch";
  const fee = feeBps !== null ? `${(feeBps / 100).toLocaleString("en-US")}%` : null;
  const t = TONE[kind];
  const played = Math.min(room.round, room.roundsMax);
  // Winners first, then everyone knocked out.
  const list = [...room.players].sort((a, b) => Number(b.alive) - Number(a.alive));

  useGSAP(
    () => {
      if (reducedMotion()) return;
      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.from("[data-glow]", { scale: 0.4, autoAlpha: 0, duration: 0.7 })
        .from("[data-mascot]", { y: 40, autoAlpha: 0, duration: 0.55 }, "<0.05")
        .from(
          "[data-stamp]",
          { scale: 2.6, rotation: -30, autoAlpha: 0, duration: 0.32, ease: "power4.in" },
          "-=0.1",
        )
        .to("[data-mascot]", {
          keyframes: { x: [-6, 6, -4, 3, 0] },
          duration: 0.3,
          ease: "none",
        })
        .from("[data-prize]", { y: 16, autoAlpha: 0, duration: 0.45 }, "-=0.2")
        .from(
          "[data-dot]",
          { scale: 0, duration: 0.25, stagger: 0.04, ease: "back.out(3)" },
          "-=0.2",
        )
        .from("[data-row]", { y: 10, autoAlpha: 0, duration: 0.3, stagger: 0.05 }, "-=0.3")
        .from("[data-cta]", { y: 12, autoAlpha: 0, duration: 0.35 }, "-=0.15");
      if (kind === "won")
        gsap.to("[data-rays]", { rotation: 360, duration: 40, repeat: -1, ease: "none" });
    },
    { scope },
  );

  return (
    <div
      ref={scope}
      // Exactly the space between the back link and the tab bar, so the page never scrolls:
      // the screen less the top bar (3.5rem), the tab bar padding (5.5rem) and the back link row.
      className="relative isolate flex h-[calc(var(--app-h,100dvh)-11.25rem-env(safe-area-inset-bottom))] min-h-0 flex-col items-center text-center"
    >
      {/* Light behind Beagly, and slow rays when you won. */}
      <span
        data-glow
        aria-hidden
        className="absolute top-2 left-1/2 -z-10 size-[300px] -translate-x-1/2 rounded-full blur-3xl"
        style={{ background: t.glow }}
      />
      {kind === "won" && (
        <span
          data-rays
          aria-hidden
          className="absolute top-[-40px] left-1/2 -z-10 -ml-[190px] size-[380px] rounded-full opacity-[0.12] [background:repeating-conic-gradient(#fff_0_6deg,transparent_6deg_20deg)] [mask-image:radial-gradient(circle,black_20%,transparent_68%)]"
        />
      )}

      <p className="mt-1 shrink-0 text-[0.625rem] font-semibold tracking-[0.2em] text-white/45 uppercase">
        Battle Royale
      </p>

      <div className="relative mt-1 flex min-h-[112px] w-full shrink basis-[218px] items-end justify-center">
        {/* biome-ignore lint/performance/noImgElement: static mascot art */}
        <img
          data-mascot
          src={t.mascot}
          alt=""
          width={936}
          height={1152}
          className="h-full max-h-[210px] w-auto drop-shadow-[0_18px_30px_rgb(0_0_0/0.7)]"
        />
        <span
          data-stamp
          className={`absolute inset-x-0 bottom-[6%] mx-auto w-fit rounded-[0.3em] border-[0.1em] bg-background/70 px-[0.4em] py-[0.1em] text-[clamp(1.75rem,5.2vh,2.5rem)] leading-none font-black tracking-[0.14em] backdrop-blur-sm ${t.text} ${t.border}`}
          style={{
            transform: "rotate(-8deg)",
            textShadow: `0 0 24px ${t.glow}`,
            boxShadow: `0 0 32px ${t.glow}`,
          }}
        >
          {t.stamp}
        </span>
      </div>

      <div data-prize className="mt-4 flex shrink-0 flex-col items-center gap-1">
        {kind === "draw" ? (
          <>
            <p className="text-[2.75rem] leading-none font-black tracking-tight text-accent tabular-nums [text-shadow:0_0_28px_rgb(255_181_71/0.4)]">
              {amount(share)} back
            </p>
            <p className="max-w-[20rem] text-xs text-white/55">
              {everyoneIn ? "Nobody was knocked out." : `${winners.length} players share the pot.`}{" "}
              {me?.alive
                ? everyoneIn && net !== null && net < 0n
                  ? `${amount(-net)} less than your entry${fee ? `, the ${fee} fee` : ""}.`
                  : netLine(net)
                : `Each of them gets ${amount(share)} back.`}
            </p>
          </>
        ) : kind === "won" ? (
          <>
            <p className="text-[2.75rem] leading-none font-black tracking-tight text-run tabular-nums [text-shadow:0_0_28px_rgb(40_230_150/0.45)]">
              {amount(share, true)}
            </p>
            <p className="max-w-[20rem] text-xs text-white/55">
              {[
                netLine(net),
                winners.length > 1 ? `Split with ${winners.length - 1} more.` : "",
                "Paid into your Beagly balance.",
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
          </>
        ) : (
          <>
            <p className="text-2xl leading-tight font-bold">
              {winners.length === 1
                ? `${name(winners[0])} takes the pot`
                : `${winners.length} players share the pot`}
            </p>
            <p className="text-sm text-white/55">
              Prize {amount(share)}
              {winners.length > 1 ? " each" : ""}
            </p>
          </>
        )}
      </div>

      {/* How far the room went: one dot per round. */}
      <div className="mt-5 flex shrink-0 flex-col items-center gap-2">
        <div className="flex gap-1.5" aria-hidden>
          {Array.from({ length: room.roundsMax }, (_, i) => (
            <span
              data-dot
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed list of round slots
              key={i}
              className={`size-2 rounded-full ${i < played ? "bg-accent shadow-[0_0_8px_rgb(255_181_71/0.7)]" : "bg-white/[0.12]"}`}
            />
          ))}
        </div>
        <p className="text-xs text-white/55">{endedWhy(room, winners.length)}</p>
      </div>

      <ul className="mt-4 flex min-h-0 w-full shrink-[2] flex-col overflow-hidden text-left">
        {list.slice(0, 4).map((pl) => (
          <li
            data-row
            key={pl.playerAccount}
            className="flex items-center gap-2 border-t border-white/[0.06] px-1 py-2 text-xs"
          >
            <span
              className={`size-1.5 rounded-full ${!pl.alive ? "bg-white/20" : draw ? "bg-accent" : "bg-run"}`}
            />
            <span
              className={`min-w-0 flex-1 truncate font-mono ${pl.alive ? "" : "text-white/40"}`}
            >
              {name(pl)}
              {me?.playerAccount === pl.playerAccount && (
                <span className="ml-1.5 font-sans text-accent">you</span>
              )}
            </span>
            <span
              className={`font-semibold tabular-nums ${pl.alive ? (draw ? "text-accent" : "text-run") : "text-white/35"}`}
            >
              {pl.alive ? amount(share, !draw) : "Out"}
            </span>
          </li>
        ))}
        {list.length > 4 && (
          <li data-row className="border-t border-white/[0.06] px-1 pt-2 text-xs text-white/40">
            {list.length - 4} more knocked out
          </li>
        )}
      </ul>

      <div className="min-h-3 flex-1" aria-hidden />
      <div data-cta className="flex w-full shrink-0 flex-col items-center gap-2 pb-1">
        <Link
          href="/royale"
          className="grid h-12 w-full place-items-center rounded-full bg-accent text-sm font-semibold text-ink shadow-[0_8px_32px_rgb(255_181_71/0.35)]"
        >
          Play another room
        </Link>
        <p className="text-[0.6875rem] text-white/40">
          Pot {tusdc(room.pot)}
          {feeBps !== null ? `, less a ${(feeBps / 100).toLocaleString("en-US")}% fee` : ""}
        </p>
      </div>
    </div>
  );
}
