"use client";

import { randomSalt } from "@beagly/client";
import type { DisguisedCard, Reveal, RoomPlayer, RoomState, Side } from "@beagly/shared";
import { Check, ChevronDown, ChevronLeft, Copy, Lock, Swords } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertDialog, AlertWhen } from "@/components/alert-dialog";
import { Attribution } from "@/components/attribution";
import { BottomSheet } from "@/components/bottom-sheet";
import { CARD_SURFACE, CardFront } from "@/components/card/card-front";
import { Chip } from "@/components/chip";
import { SwipeCard, type SwipeCardHandle } from "@/components/feed/swipe-card";
import { useReducedMotion } from "@/components/feed/use-reduced-motion";
import { SolanaLoader } from "@/components/loader/solana-loader";
import { QuickSetup } from "@/components/quick/quick-setup";
import { RevealView } from "@/components/reveal/reveal-view";
import { ShimmerButton } from "@/components/shimmer-button";
import { usePlayer } from "@/components/wallet/use-player";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import { ApiFailure, roomRound } from "@/lib/api";
import { shortAddr, tusdc } from "@/lib/format";
import {
  buildJoinTx,
  buildPickTx,
  followRoom,
  forgetPick,
  joinRoom,
  pickRoom,
  type RoyaleRules,
  readPick,
  rememberMyRoom,
  roomFeeBps,
  royaleRules,
  type StoredPick,
  savePick,
  type Transport,
  toHex,
} from "@/lib/royale";
import { errorText, revealWhenSettled } from "@/lib/solana/relay";
import { RoomEnd } from "./end-panel";
import { inSecs, nextDrawAt, reviewLeft, shouldCloseResult } from "./review";
import { clock, useNow } from "./shared";

/** The card of the round in play, and whether this player was still in when it was dealt. */
interface Played {
  drawId: string;
  /** `RoomState.round` while it was in play (rounds settled before it). */
  round: number;
  card: DisguisedCard;
  meAlive: boolean | null;
}

interface Result extends Played {
  reveal: Reveal | null;
  pick: StoredPick | null;
  error: string | null;
  /** This player's state right after the round settled. */
  aliveAfter: boolean | null;
}

const sameMe = (pl: RoomPlayer, wallet: string | null, account: string | null) =>
  (wallet !== null && pl.wallet === wallet) || (account !== null && pl.playerAccount === account);

/** /royale/[address]: lobby, rounds, reveals and the result of one room, live. */
export function RoyaleRoom({ address, code: codeParam }: { address: string; code: string | null }) {
  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  const now = useNow(250);

  const router = useRouter();
  const [room, setRoom] = useState<RoomState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [transport, setTransport] = useState<Transport>("connecting");
  const [rules, setRules] = useState<RoyaleRules | null>(null);
  const [feeBps, setFeeBps] = useState<number | null>(null);

  const [played, setPlayed] = useState<Played | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [, setPickTick] = useState(0);

  // The review window between rounds as this screen first saw it: its length is the server's
  // setting, so the countdown bars run from the first reading (the sheet and the placeholder share it).
  const drawAt = room ? nextDrawAt(room) : null;
  const [review, setReview] = useState<{ at: number; total: number } | null>(null);
  useEffect(() => {
    if (drawAt !== null && review?.at !== drawAt)
      setReview({ at: drawAt, total: Math.max(1, drawAt - Date.now() / 1000) });
  }, [drawAt, review]);
  const reviewTotal = review && review.at === drawAt ? review.total : null;

  const fetchedDraws = useRef(new Set<string>());
  const revealedDraws = useRef(new Set<string>());

  // ---- live room state (SSE, polling fallback) ----
  useEffect(() => {
    const stop = followRoom(address, {
      state: (s) => {
        setRoom(s);
        setLoadError(null);
      },
      error: (e) => {
        if (e instanceof ApiFailure && e.code === "no_room") setGone(true);
        else setLoadError(errorText(e));
      },
      transport: setTransport,
    });
    return stop;
  }, [address]);

  useEffect(() => {
    let live = true;
    royaleRules()
      .then((r) => live && setRules(r))
      .catch(() => {});
    roomFeeBps(address)
      .then((f) => live && setFeeBps(f))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [address]);

  const account = p.player?.address ?? null;
  const me = room?.players.find((pl) => sameMe(pl, w.address, account)) ?? null;
  const meRef = useRef(me);
  meRef.current = me;
  // In this room (created, joined here or elsewhere): keep it for the lobby's "Your rooms".
  const inRoom = !!me;
  useEffect(() => {
    if (inRoom && w.address) rememberMyRoom(w.address, address, codeParam);
  }, [inRoom, w.address, address, codeParam]);

  // ---- the round's card, once per draw ----
  const inRound = room && (room.phase === "picking" || room.phase === "revealing");
  useEffect(() => {
    if (!room || !inRound || fetchedDraws.current.has(room.drawId)) return;
    const { drawId, round } = room;
    fetchedDraws.current.add(drawId);
    roomRound(address)
      .then((r) => {
        if (!r.card) {
          fetchedDraws.current.delete(drawId);
          return;
        }
        const m = meRef.current;
        setPlayed({ drawId, round, card: r.card, meAlive: m ? m.alive : null });
      })
      .catch(() => fetchedDraws.current.delete(drawId));
  }, [room, inRound, address]);

  // ---- the reveal, once the round has settled (round moved on, or the room ended) ----
  useEffect(() => {
    if (!room || !played || revealedDraws.current.has(played.drawId)) return;
    const settled =
      room.round > played.round || room.status === "finished" || room.status === "cancelled";
    if (!settled) return;
    revealedDraws.current.add(played.drawId);
    const pick = readPick(address, played.drawId);
    const m = meRef.current;
    const base: Result = {
      ...played,
      reveal: null,
      pick,
      error: null,
      aliveAfter: m ? m.alive : null,
    };
    setResults((rs) => [...rs, base]);
    revealWhenSettled(played.card.setId, played.card.leafIndex, 30)
      .then((r) => {
        forgetPick(address, played.drawId);
        setResults((rs) =>
          rs.map((x) => (x.drawId === played.drawId ? { ...x, reveal: r.reveal } : x)),
        );
      })
      .catch((e) =>
        setResults((rs) =>
          rs.map((x) => (x.drawId === played.drawId ? { ...x, error: errorText(e) } : x)),
        ),
      );
  }, [room, played, address]);

  // ---- your pick ----
  const ready = p.player !== null && p.sessionStatus === "active" && p.session !== null;
  // Read on every render; setPickTick re-renders after a pick is saved or dropped.
  const myPick = room ? readPick(address, room.drawId) : null;
  const cardNow = played && room && played.drawId === room.drawId ? played.card : null;
  const canPick =
    !!room &&
    room.phase === "picking" &&
    !!me?.alive &&
    !me.committed &&
    !myPick &&
    !!cardNow &&
    ready &&
    (now === null || room.endsAt === null || now < room.endsAt);

  /** Seals the call; true once it is sent (the card then stays out of the swipe). */
  const pick = async (side: Side): Promise<boolean> => {
    if (!room || !canPick || !p.session || !p.relayer || !p.player) return false;
    setPicking(true);
    setPickError(null);
    const salt = randomSalt();
    const drawId = room.drawId;
    try {
      const tx = await buildPickTx({
        session: p.session,
        relayer: p.relayer,
        playerAccount: p.player.address,
        room: address,
        drawId,
        side,
        salt,
      });
      // Kept before sending: the server reveals it, but this is how the screen knows your pick.
      savePick(address, drawId, { side, salt: toHex(salt), round: room.round });
      setPickTick((t) => t + 1);
      await pickRoom(address, tx, side, toHex(salt));
      return true;
    } catch (e) {
      if (!(e instanceof ApiFailure && e.code === "in_flight")) forgetPick(address, drawId);
      setPickTick((t) => t + 1);
      setPickError(errorText(e));
      return false;
    } finally {
      setPicking(false);
    }
  };

  // ← RUG, → RUN: the card flies as if swiped. Not while a sheet is open.
  const swipeRef = useRef<SwipeCardHandle | null>(null);
  const reduced = useReducedMotion();
  const [setup, setSetup] = useState(false);
  useEffect(() => {
    if (!canPick) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (document.querySelector("[aria-modal='true']")) return;
      if (e.key === "ArrowLeft") swipeRef.current?.fling("RUG");
      else if (e.key === "ArrowRight") swipeRef.current?.fling("RUN");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canPick]);

  // ---- render ----
  if (!room)
    return (
      <div className="flex flex-1 flex-col gap-3 px-4 pt-1">
        <BackLink />
        {gone ? (
          <AlertDialog
            tone="warning"
            title="Room not found"
            message="This room has ended and closed, or it does not exist."
            // Every way out (the button, the backdrop, Escape) goes back to the rooms.
            action={{ label: "All rooms", run: () => {} }}
            cancel={false}
            onClose={() => router.push("/royale")}
          />
        ) : (
          <div aria-hidden className={`h-[344px] motion-safe:animate-pulse ${CARD_SURFACE}`} />
        )}
        <AlertWhen message={gone ? null : loadError} />
      </div>
    );

  const alive = room.players.filter((pl) => pl.alive).length;
  const latest = results.at(-1) ?? null;
  const showResult = latest && !dismissed.has(latest.drawId) ? latest : null;
  const dismiss = (drawId: string) => setDismissed((d) => new Set(d).add(drawId));
  const left = now === null || room.endsAt === null ? null : room.endsAt - now;
  const inPlay = room.phase === "picking" || room.phase === "revealing";
  const predicted = room.players.filter((pl) => pl.alive && pl.committed).length;
  // Between rounds the server may hold the next draw so players can read the answer.
  const reviewSecs = reviewLeft(room, now);
  const reviewing = reviewSecs !== null && reviewSecs > 0;
  // Why the card cannot be called right now (shown over it).
  const waiting =
    room.phase === "revealing"
      ? "Time's up. Opening everyone's calls…"
      : myPick || me?.committed
        ? `Your call${myPick ? ` (${myPick.side})` : ""} is sealed. Waiting for the others.`
        : me && !me.alive
          ? "You're out. Watching this round."
          : me && !ready
            ? "This browser can't sign your call."
            : me
              ? "Loading the card…"
              : "You're watching this room.";

  return (
    <div data-swipe-scope className="flex flex-1 flex-col gap-2.5 px-4 pt-1">
      <div className="flex items-center justify-between gap-2">
        <BackLink />
        <span className="text-[0.6875rem] text-white/40" aria-live="polite">
          {transport === "live" ? "Live" : transport === "polling" ? "Updating" : "Connecting…"}
        </span>
      </div>
      {room.phase !== "lobby" && room.phase !== "finished" && (
        <div className="flex flex-wrap items-center gap-2">
          <Chip label="Round">
            {room.status === "open"
              ? "—"
              : `${Math.min(room.round + (room.status === "running" ? 1 : 0), room.roundsMax)}/${room.roundsMax}`}
          </Chip>
          <Chip label={room.status === "open" ? "Players" : "Still in"}>
            {room.status === "open"
              ? `${room.players.length}/${room.maxPlayers}`
              : `${alive}/${room.players.length}`}
          </Chip>
          <Chip label="Pot">{tusdc(room.pot)}</Chip>
        </div>
      )}

      {inPlay && (
        <Timer
          left={left}
          total={room.phase === "picking" ? (rules?.pickSecs ?? 15) : (rules?.revealSecs ?? 15)}
          label={room.phase === "picking" ? "to call" : "to open the calls"}
        />
      )}

      {room.phase === "lobby" && (
        <LobbyPanel
          room={room}
          left={left}
          me={me}
          codeParam={codeParam}
          rules={rules}
          player={p}
          ready={ready}
          onSetup={() => setSetup(true)}
        />
      )}

      {inPlay && cardNow && (
        <div className="relative flex flex-col">
          <SwipeCard
            key={room.drawId}
            ref={swipeRef}
            onSwipe={pick}
            disabled={!canPick || picking}
            reducedMotion={reduced}
          >
            <CardFront card={cardNow} />
          </SwipeCard>
          {!canPick && !picking && (
            <div className="absolute inset-0 grid place-items-center rounded-3xl bg-background/55 px-6 text-center backdrop-blur-[3px]">
              <div className="flex flex-col items-center gap-1">
                <span className="rounded-full border border-white/10 bg-surface px-3.5 py-1.5 text-sm font-semibold text-white/85">
                  {waiting}
                </span>
                <span className="text-xs text-white/55">
                  {predicted} of {alive} have called
                </span>
                {me && !ready && room.phase === "picking" && (
                  <button
                    type="button"
                    onClick={() => setSetup(true)}
                    className="mt-2 rounded-full bg-accent px-4 py-2 text-xs font-semibold text-ink"
                  >
                    Set up this browser
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {inPlay && !cardNow && (
        <div aria-hidden className={`h-[344px] motion-safe:animate-pulse ${CARD_SURFACE}`} />
      )}
      {room.phase === "drawing" && !showResult && reviewSecs !== null && reviewSecs > 0 && (
        <section
          className={`flex h-[344px] flex-col justify-center gap-4 px-6 text-center ${CARD_SURFACE}`}
        >
          <ReviewCountdown left={reviewSecs} total={reviewTotal} label="Next card" big />
          <p className="text-xs text-white/50">
            Round {room.round} is over. The card for round {room.round + 1} shows up here.
          </p>
        </section>
      )}

      {room.phase === "finished" && room.status === "finished" && (
        <RoomEnd room={room} me={me} feeBps={feeBps} />
      )}
      {room.phase === "cancelled" && <EndPanel room={room} me={me} />}

      {room.phase !== "lobby" && room.status !== "finished" && (
        <>
          <PlayersList room={room} me={me} />
          <div className="min-h-0 flex-1" aria-hidden />
        </>
      )}

      {pickError && <AlertDialog message={pickError} onClose={() => setPickError(null)} />}

      {inPlay && (
        <>
          <div className="grid grid-cols-2 gap-3">
            {(["RUG", "RUN"] as const).map((side) => (
              <ShimmerButton
                key={side}
                tone={side === "RUG" ? "rug" : "run"}
                disabled={!canPick || picking}
                onClick={() => swipeRef.current?.fling(side)}
                aria-label={`Call ${side}`}
                className="h-12 disabled:cursor-not-allowed"
              >
                {side}
              </ShimmerButton>
            ))}
          </div>
          <p className="text-center text-[0.6875rem] text-white/45">
            Swipe the card left or right. No skipping: no call before the timer ends counts as
            wrong.
          </p>
          <Attribution />
        </>
      )}

      {/* Waits on Solana. */}
      {picking && <SolanaLoader label="Sealing your call on Solana…" />}
      {room.phase === "drawing" && !showResult && !reviewing && (
        <SolanaLoader label={`Drawing the card for round ${room.round + 1} on Solana…`} />
      )}

      {/* The last card's answer, and what it meant for you. */}
      {showResult && (
        <BottomSheet
          key={showResult.drawId}
          title={`Round ${showResult.round + 1}`}
          peek="/detective/peek.webp"
          onClose={() => dismiss(showResult.drawId)}
        >
          {(close) => (
            <ResultView
              result={showResult}
              room={room}
              now={now}
              reviewTotal={reviewTotal}
              onNext={close}
            />
          )}
        </BottomSheet>
      )}

      {setup && !ready && (
        <BottomSheet
          title="Play Battle Royale"
          peek="/modes/royale.webp"
          peekRatio={1152 / 928}
          peekCut={0.56}
          peekWidth={150}
          peekFront={false}
          onClose={() => setSetup(false)}
        >
          <p className="mb-3 text-sm text-white/60">
            Rooms play with test tUSDC. It's free and has no real value.
          </p>
          <QuickSetup player={p} stake={BigInt(room.entry)} />
        </BottomSheet>
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/royale"
      className="inline-flex items-center gap-1 text-xs font-medium text-white/60 hover:text-white"
    >
      <ChevronLeft size={14} aria-hidden />
      All rooms
    </Link>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return <section className={`flex flex-col gap-3 p-5 ${CARD_SURFACE}`}>{children}</section>;
}

function Timer({ left, total, label }: { left: number | null; total: number; label: string }) {
  const frac = left === null ? 1 : Math.max(0, Math.min(1, left / total));
  const urgent = left !== null && left <= 5;
  return (
    <div className="flex items-center gap-3">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/8" aria-hidden>
        <div
          className={`h-full rounded-full transition-[width] duration-300 ease-linear motion-reduce:transition-none ${urgent ? "bg-rug" : "bg-accent"}`}
          style={{ width: `${frac * 100}%` }}
        />
      </div>
      <span className="shrink-0 text-xs text-white/55">
        <span
          className={`font-mono text-sm font-semibold tabular-nums ${urgent ? "text-rug" : "text-white"}`}
        >
          {left === null ? "—" : `${Math.max(0, Math.ceil(left))}s`}
        </span>{" "}
        {label}
      </span>
    </div>
  );
}

function LobbyPanel({
  room,
  left,
  me,
  codeParam,
  rules,
  player: p,
  ready,
  onSetup,
}: {
  room: RoomState;
  left: number | null;
  me: RoomPlayer | null;
  codeParam: string | null;
  rules: RoyaleRules | null;
  player: ReturnType<typeof usePlayer>;
  ready: boolean;
  /** Opens the setup sheet (connect, get test tUSDC, deposit). */
  onSetup: () => void;
}) {
  const w = useBeaglyWallet();
  const [code, setCode] = useState(codeParam ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const started = left !== null && left <= 0;
  const full = room.players.length >= room.maxPlayers;
  const balance = p.player?.data.balance ?? null;
  const entry = BigInt(room.entry);
  const cleanCode = code.trim().toUpperCase();

  const join = async () => {
    if (!p.player || !p.session || !p.relayer) return;
    setBusy(true);
    setError(null);
    try {
      const tx = await buildJoinTx({
        session: p.session,
        relayer: p.relayer,
        playerAccount: p.player.address,
        room: room.address,
        private: room.private,
      });
      await joinRoom(room.address, tx, room.private ? cleanCode : undefined);
      void p.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const connected = Boolean(w.connected && w.address);
  const canJoin = !me && !started && room.status === "open" && !full;
  const needsSetup = !connected || !ready || (balance !== null && balance < entry);

  return (
    <>
      <section className={`flex flex-col items-center gap-5 p-5 text-center ${CARD_SURFACE}`}>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[0.6875rem] font-semibold text-white/75 ring-1 ring-white/10">
            {room.private ? <Lock size={12} aria-hidden /> : <Swords size={12} aria-hidden />}
            {room.private ? "Private room" : "Public room"}
          </span>
          {room.private && codeParam && (
            <button
              type="button"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(`${window.location.origin}/royale/${room.address}?code=${codeParam}`)
                  .then(() => setCopied(true))
              }
              className="inline-flex items-center gap-1.5 rounded-full bg-accent/12 px-3 py-1 font-mono text-[0.6875rem] font-bold tracking-[0.2em] text-accent ring-1 ring-accent/30"
              aria-label={`Copy the invite link for code ${codeParam.toUpperCase()}`}
            >
              {codeParam.toUpperCase()}
              {copied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
            </button>
          )}
        </div>

        <div>
          <p className="text-6xl leading-none font-bold tracking-tight tabular-nums">
            {left === null ? "—" : started ? "0:00" : clock(left)}
          </p>
          <p className="mt-2 text-xs text-white/50">
            {started ? "Starting: the first card is on its way" : "until the first card"}
          </p>
        </div>

        <dl className="grid w-full grid-cols-3 divide-x divide-white/8 rounded-2xl bg-white/[0.03] py-3 ring-1 ring-white/6">
          {[
            ["Entry", tusdc(room.entry)],
            ["Pot", tusdc(room.pot)],
            ["Players", `${room.players.length}/${room.maxPlayers}`],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-[0.625rem] tracking-wide text-white/45 uppercase">{k}</dt>
              <dd className="m-0 mt-0.5 text-sm font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>

        {/* The seats: who is in so far, then the empty ones. */}
        <ul className="grid w-full grid-cols-8 gap-2" aria-label="Seats">
          {Array.from({ length: room.maxPlayers }, (_, i) => {
            const pl = room.players[i];
            const you = pl && me?.playerAccount === pl.playerAccount;
            return (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed seat slots
                key={i}
                className={`grid aspect-square place-items-center rounded-full text-[0.625rem] font-bold ${
                  pl
                    ? you
                      ? "bg-accent text-ink"
                      : "bg-white/12 text-white/80"
                    : "border border-dashed border-white/12"
                }`}
                title={pl ? (pl.wallet ?? pl.playerAccount) : "Empty seat"}
              >
                {pl ? (you ? "You" : (pl.wallet ?? pl.playerAccount).slice(0, 2)) : ""}
              </li>
            );
          })}
        </ul>
        <p className="-mt-2 text-xs text-white/50">
          {me
            ? "You're in. Keep this page open: the first card shows up here."
            : room.players.length < 2
              ? "Needs 2 players to start. With fewer, entries go back."
              : `${rules?.pickSecs ?? 15} seconds per card. One miss and you're out.`}
        </p>
      </section>

      <div className="min-h-0 flex-1" aria-hidden />

      {/* The way in, at the bottom by the tab bar, like the calls in a game. */}
      {!me && (
        <div className="flex flex-col gap-2">
          {!canJoin ? (
            <p className="text-center text-sm text-white/55">
              {full ? "This room is full." : "This room is no longer taking players."}
            </p>
          ) : !connected || (needsSetup && !p.loading) ? (
            <ShimmerButton tone="accent" onClick={onSetup} className="h-12 w-full">
              Set up to join
            </ShimmerButton>
          ) : (
            <>
              {room.private && !codeParam && (
                <input
                  aria-label="Room code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, "").slice(0, 6))}
                  placeholder="6-letter room code"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-12 rounded-full border border-white/10 bg-white/[0.04] px-4 text-center font-mono tracking-widest uppercase outline-none placeholder:font-sans placeholder:tracking-normal placeholder:normal-case placeholder:text-white/35 focus:border-accent/60"
                />
              )}
              <ShimmerButton
                tone="accent"
                disabled={busy || p.loading || (room.private && cleanCode.length !== 6)}
                onClick={() => void join()}
                className="h-12 w-full"
              >
                Join for {tusdc(room.entry)}
              </ShimmerButton>
              <p className="text-center text-[0.6875rem] text-white/45">
                Taken from your Beagly balance ({balance === null ? "—" : tusdc(balance.toString())}
                ).
              </p>
            </>
          )}
        </div>
      )}
      {busy && <SolanaLoader label="Joining the room on Solana…" />}
      {error ? (
        <AlertDialog message={error} onClose={() => setError(null)} />
      ) : (
        <AlertWhen message={p.error} />
      )}
    </>
  );
}

/** What the round meant for this player, in one line. */
function resultLine(r: Result): string | null {
  if (!r.meAlive) return null;
  const right = r.reveal && r.pick ? r.pick.side === r.reveal.outcome : null;
  if (r.aliveAfter === false)
    return r.pick ? "Wrong call. You're out." : "No prediction before the timer ended. You're out.";
  if (right === false || (!r.pick && r.reveal))
    return "Everyone missed this card, so nobody is out this round.";
  if (right) return "Right call. You're still in.";
  return null;
}

/** The time left before the next card, as words and a thin bar that empties over the window. */
function ReviewCountdown({
  left,
  total,
  label,
  big = false,
}: {
  left: number;
  /** Length of the window as first seen; null until known (the bar then shows full). */
  total: number | null;
  label: string;
  big?: boolean;
}) {
  const frac = total === null ? 1 : Math.max(0, Math.min(1, left / total));
  return (
    <div className="flex flex-col gap-2">
      <p className={big ? "text-base font-semibold text-white/85" : "text-xs text-white/55"}>
        {label} in{" "}
        <span
          className={`font-mono font-semibold text-white tabular-nums ${big ? "text-2xl" : "text-sm"}`}
        >
          {inSecs(left)}
        </span>
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/8" aria-hidden>
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-300 ease-linear motion-reduce:transition-none"
          style={{ width: `${frac * 100}%` }}
        />
      </div>
    </div>
  );
}

function ResultView({
  result,
  room,
  now,
  reviewTotal,
  onNext,
}: {
  result: Result;
  room: RoomState;
  now: number | null;
  reviewTotal: number | null;
  onNext: () => void;
}) {
  const line = resultLine(result);
  const out = result.meAlive && result.aliveAfter === false;
  const correct = result.pick && result.reveal ? result.pick.side === result.reveal.outcome : null;

  // Close on our own once the review window runs out or the next card is dealt, so the player
  // lands on the new card with its full timer. Only after a window was shown: without
  // `nextDrawAt` the sheet stays until the player closes it, as before.
  const left = reviewLeft(room, now);
  const windowShown = left !== null;
  const [hadReview, setHadReview] = useState(false);
  useEffect(() => {
    if (windowShown) setHadReview(true);
  }, [windowShown]);
  const autoClose = shouldCloseResult(room, result.drawId, hadReview || windowShown, now);
  useEffect(() => {
    if (autoClose) onNext();
  }, [autoClose, onNext]);

  return (
    <div className="flex flex-col gap-4">
      {left !== null && left > 0 && (
        <ReviewCountdown left={left} total={reviewTotal} label="Next round" />
      )}
      {line && (
        <p
          className={`rounded-2xl p-3 text-center text-sm font-semibold ring-1 ${
            out
              ? "bg-rug/10 text-rug ring-rug/25"
              : correct
                ? "bg-run/10 text-run ring-run/25"
                : "bg-white/[0.05] text-white/80 ring-white/10"
          }`}
        >
          {line}
        </p>
      )}
      {result.reveal ? (
        <RevealView
          card={result.card}
          reveal={result.reveal}
          correct={result.meAlive ? correct : null}
          onNext={onNext}
          nextLabel={out ? "Keep watching" : "Continue"}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-white/65">
            {result.error
              ? `The answer for ${result.card.alias} did not load: ${result.error}`
              : `Loading the answer for ${result.card.alias}…`}
          </p>
          <ShimmerButton tone="accent" onClick={onNext} className="h-12 w-full">
            Close
          </ShimmerButton>
        </div>
      )}
    </div>
  );
}

function EndPanel({ me }: { room: RoomState; me: RoomPlayer | null }) {
  return (
    <Panel>
      <p className="text-xl font-bold">Room cancelled</p>
      <p className="text-sm text-white/60">
        {me
          ? "Your entry goes back to your Beagly balance."
          : "Every entry goes back to its player."}
      </p>
      <Link
        href="/royale"
        className="grid h-12 place-items-center rounded-full bg-accent text-sm font-semibold text-ink"
      >
        Find another room
      </Link>
    </Panel>
  );
}

function PlayersList({ room, me }: { room: RoomState; me: RoomPlayer | null }) {
  const started = room.status !== "open";
  const alive = room.players.filter((pl) => pl.alive).length;
  return (
    <details className={`group p-4 text-sm ${CARD_SURFACE}`} open={!started}>
      <summary className="flex cursor-pointer list-none items-center justify-between font-semibold">
        <span>
          Players{" "}
          <span className="font-normal text-white/50">
            {started ? `${alive} still in of ${room.players.length}` : room.players.length}
          </span>
        </span>
        <ChevronDown
          size={16}
          className="text-white/50 transition-transform group-open:rotate-180 motion-reduce:transition-none"
          aria-hidden
        />
      </summary>
      {room.players.length === 0 ? (
        <p className="mt-3 text-white/50">No one has joined yet.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {room.players.map((pl) => {
            const state = !started
              ? "Joined"
              : !pl.alive
                ? "Out"
                : room.phase === "picking" || room.phase === "revealing"
                  ? pl.committed
                    ? "Called"
                    : "Thinking"
                  : "In";
            return (
              <li key={pl.playerAccount} className="flex items-center justify-between gap-2">
                <span
                  className={`font-mono text-xs ${started && !pl.alive ? "text-white/35" : ""}`}
                >
                  {shortAddr(pl.wallet ?? pl.playerAccount)}
                  {me?.playerAccount === pl.playerAccount && (
                    <span className="ml-1.5 font-sans text-accent">you</span>
                  )}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ${
                    !started
                      ? "bg-white/[0.06] text-white/55"
                      : !pl.alive
                        ? "bg-white/[0.04] text-white/35"
                        : state === "Called"
                          ? "bg-run/15 text-run"
                          : "bg-accent/12 text-accent"
                  }`}
                >
                  {state}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </details>
  );
}
