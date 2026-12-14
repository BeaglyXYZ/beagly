"use client";

import { randomSalt } from "@beagly/client";
import type { DisguisedCard, Reveal, RoomPlayer, RoomState, Side } from "@beagly/shared";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Attribution } from "@/components/attribution";
import { CardFront } from "@/components/card/card-front";
import { RevealView } from "@/components/reveal/reveal-view";
import { usePlayer } from "@/components/wallet/use-player";
import { WalletBar, WalletGate } from "@/components/wallet/wallet-gate";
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
  roomFeeBps,
  royaleRules,
  type StoredPick,
  savePick,
  type Transport,
  toHex,
} from "@/lib/royale";
import { errorText, revealWhenSettled } from "@/lib/solana/relay";
import { clock, RulesLine, SetupNotice, useNow } from "./shared";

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

  const pick = async (side: Side) => {
    if (!room || !canPick || !p.session || !p.relayer || !p.player) return;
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
    } catch (e) {
      if (!(e instanceof ApiFailure && e.code === "in_flight")) forgetPick(address, drawId);
      setPickTick((t) => t + 1);
      setPickError(errorText(e));
    } finally {
      setPicking(false);
    }
  };

  const keys = useRef(pick);
  keys.current = pick;
  useEffect(() => {
    if (!canPick) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowLeft") void keys.current("RUG");
      else if (e.key === "ArrowRight") void keys.current("RUN");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canPick]);

  // ---- render ----
  if (!room)
    return (
      <div className="flex flex-col gap-3 px-4 py-6">
        <BackLink />
        {gone ? (
          <p className="text-sm text-white/70">
            This room has ended and closed, or it does not exist.
          </p>
        ) : loadError ? (
          <p role="alert" className="text-sm text-rug">
            {loadError}
          </p>
        ) : (
          <p className="py-10 text-center text-sm text-white/60" aria-live="polite">
            Loading the room…
          </p>
        )}
      </div>
    );

  const alive = room.players.filter((pl) => pl.alive).length;
  const latest = results.at(-1) ?? null;
  const showResult = latest && !dismissed.has(latest.drawId) ? latest : null;
  const dismiss = (drawId: string) => setDismissed((d) => new Set(d).add(drawId));
  const left = now === null || room.endsAt === null ? null : room.endsAt - now;

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <BackLink />
      {w.connected && <WalletBar />}

      <dl className="grid grid-cols-3 gap-2 rounded-2xl border border-line bg-surface-2 p-3 text-center text-sm">
        <div>
          <dt className="text-xs text-white/55">Round</dt>
          <dd className="font-semibold">
            {room.status === "open"
              ? "—"
              : `${Math.min(room.round + (room.status === "running" ? 1 : 0), room.roundsMax)} of ${room.roundsMax}`}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-white/55">
            {room.status === "open" ? "Players" : "Still in"}
          </dt>
          <dd className="font-semibold">
            {room.status === "open"
              ? `${room.players.length}/${room.maxPlayers}`
              : `${alive}/${room.players.length}`}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-white/55">Pot</dt>
          <dd className="font-semibold">{tusdc(room.pot)}</dd>
        </div>
      </dl>

      {room.phase === "lobby" && (
        <LobbyPanel
          room={room}
          left={left}
          me={me}
          codeParam={codeParam}
          rules={rules}
          feeBps={feeBps}
          player={p}
          ready={ready}
        />
      )}

      {room.phase === "drawing" && !showResult && (
        <Panel>
          <p className="font-semibold">Drawing the card for round {room.round + 1}…</p>
          <p className="text-sm text-white/65">
            The card is picked at random on Solana. Everyone still in gets the same one.
          </p>
        </Panel>
      )}

      {room.phase === "picking" && canPick && cardNow && (
        <>
          {showResult && <ResultStrip result={showResult} />}
          <Timer left={left} total={rules?.pickSecs ?? 15} label="to predict" />
          <CardFront card={cardNow} />
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={picking}
              onClick={() => void pick("RUG")}
              className="rounded-full bg-rug py-3.5 text-base font-bold text-ink disabled:opacity-50"
            >
              ← RUG
            </button>
            <button
              type="button"
              disabled={picking}
              onClick={() => void pick("RUN")}
              className="rounded-full bg-run py-3.5 text-base font-bold text-ink disabled:opacity-50"
            >
              RUN →
            </button>
          </div>
          <p className="text-center text-xs text-white/55" aria-live="polite">
            {picking
              ? "Sealing your prediction on Solana…"
              : "No skipping here: no prediction before the timer ends counts as wrong."}
          </p>
          <Attribution />
        </>
      )}

      {(room.phase === "picking" || room.phase === "revealing") &&
        !canPick &&
        (showResult ? (
          <ResultView result={showResult} onNext={() => dismiss(showResult.drawId)} />
        ) : (
          <>
            <Timer
              left={left}
              total={room.phase === "picking" ? (rules?.pickSecs ?? 15) : (rules?.revealSecs ?? 15)}
              label={room.phase === "picking" ? "to predict" : "to open the picks"}
            />
            <Panel>
              <p className="font-semibold">
                {room.phase === "revealing"
                  ? "Time's up. Opening everyone's predictions…"
                  : myPick || me?.committed
                    ? `Your prediction${myPick ? ` (${myPick.side})` : ""} is sealed. Waiting for the others.`
                    : me && !me.alive
                      ? "You're out. Watching this round."
                      : me && !ready
                        ? "You're in this room, but this browser can't sign your prediction."
                        : me
                          ? "Loading the card…"
                          : "You're watching this room."}
              </p>
              <p className="text-sm text-white/65">
                {room.players.filter((pl) => pl.alive && pl.committed).length} of {alive} players
                have predicted.
              </p>
              {me && !ready && room.phase === "picking" && (
                <SetupNotice status={p.sessionStatus} hasPlayer={p.player !== null} />
              )}
            </Panel>
            {cardNow && (
              <>
                <CardFront card={cardNow} />
                <Attribution />
              </>
            )}
          </>
        ))}

      {room.phase === "drawing" && showResult && (
        <ResultView result={showResult} onNext={() => dismiss(showResult.drawId)} />
      )}

      {(room.phase === "finished" || room.phase === "cancelled") && (
        <>
          {showResult && (
            <ResultView result={showResult} onNext={() => dismiss(showResult.drawId)} />
          )}
          <EndPanel room={room} me={me} feeBps={feeBps} />
        </>
      )}

      {pickError && (
        <p role="alert" className="text-sm text-rug">
          {pickError}
        </p>
      )}

      <PlayersList room={room} me={me} />

      <p className="text-center text-[0.7rem] text-white/45" aria-live="polite">
        {transport === "live"
          ? "Live updates on"
          : transport === "polling"
            ? "Updating every 2 seconds"
            : "Connecting…"}
        {loadError ? `. Last update failed: ${loadError}` : ""}
      </p>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/royale" className="self-start text-sm text-white/65 hover:text-white">
      ← All rooms
    </Link>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-3xl border border-line bg-surface-2 p-5">
      {children}
    </section>
  );
}

function Timer({ left, total, label }: { left: number | null; total: number; label: string }) {
  const frac = left === null ? 1 : Math.max(0, Math.min(1, left / total));
  const urgent = left !== null && left <= 5;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-white/65">{label}</span>
        <span
          className={`font-mono text-lg font-semibold tabular-nums ${urgent ? "text-rug" : ""}`}
          aria-live="off"
        >
          {left === null ? "—" : `${Math.max(0, Math.ceil(left))} s`}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div
          className={`h-full rounded-full transition-[width] duration-300 ease-linear motion-reduce:transition-none ${urgent ? "bg-rug" : "bg-accent"}`}
          style={{ width: `${frac * 100}%` }}
        />
      </div>
    </div>
  );
}

function LobbyPanel({
  room,
  left,
  me,
  codeParam,
  rules,
  feeBps,
  player: p,
  ready,
}: {
  room: RoomState;
  left: number | null;
  me: RoomPlayer | null;
  codeParam: string | null;
  rules: RoyaleRules | null;
  feeBps: number | null;
  player: ReturnType<typeof usePlayer>;
  ready: boolean;
}) {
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

  return (
    <Panel>
      <p className="text-xs uppercase tracking-wide text-white/55">
        {room.private ? "Private room" : "Public room"}, entry {tusdc(room.entry)}
      </p>
      <p className="text-3xl font-semibold tabular-nums">
        {left === null ? "—" : started ? "Starting…" : `Starts in ${clock(left)}`}
      </p>
      <RulesLine rules={rules} feeBps={feeBps} />
      {room.players.length < 2 && (
        <p className="text-sm text-white/65">
          A room needs at least 2 players. If fewer join, it is cancelled and entries go back.
        </p>
      )}

      {room.private && codeParam && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3">
          <div>
            <p className="text-xs text-white/55">Room code</p>
            <p className="font-mono text-xl font-semibold tracking-[0.25em] text-accent">
              {codeParam.toUpperCase()}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(`${window.location.origin}/royale/${room.address}?code=${codeParam}`)
                .then(() => setCopied(true))
            }
            className="rounded-full border border-line px-4 py-2 text-sm"
          >
            {copied ? "Copied" : "Copy invite"}
          </button>
        </div>
      )}

      {me ? (
        <p className="rounded-2xl bg-run/10 p-3 text-sm text-run">
          You're in. Keep this page open: the first card appears when the room starts.
        </p>
      ) : started || room.status !== "open" ? (
        <p className="text-sm text-white/65">This room is no longer taking players.</p>
      ) : full ? (
        <p className="text-sm text-white/65">This room is full.</p>
      ) : (
        <WalletGate
          art="royale"
          reason="Rooms play with test tUSDC. It's free and has no real value."
        >
          {p.loading && !p.balances ? (
            <p className="text-sm text-white/60" aria-live="polite">
              Reading your account on Solana…
            </p>
          ) : !ready || (balance !== null && balance < entry) ? (
            <SetupNotice
              status={p.sessionStatus}
              hasPlayer={p.player !== null}
              lowBalance={tusdc(room.entry)}
            />
          ) : (
            <div className="flex flex-col gap-2">
              {room.private && (
                <input
                  aria-label="Room code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, "").slice(0, 6))}
                  placeholder="6-letter room code"
                  autoComplete="off"
                  spellCheck={false}
                  className="rounded-full border border-line bg-surface px-4 py-2.5 font-mono uppercase tracking-widest placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-white/40"
                />
              )}
              <button
                type="button"
                disabled={busy || (room.private && cleanCode.length !== 6)}
                onClick={() => void join()}
                className="rounded-full bg-accent px-5 py-3 font-semibold text-ink disabled:opacity-50"
              >
                {busy ? "Joining on Solana…" : `Join for ${tusdc(room.entry)}`}
              </button>
              <p className="text-xs text-white/55">
                Your balance: {balance === null ? "—" : tusdc(balance.toString())}. The entry is
                taken from it when you join.
              </p>
            </div>
          )}
        </WalletGate>
      )}
      {(error || p.error) && (
        <p role="alert" className="text-sm text-rug">
          {error ?? p.error}
        </p>
      )}
    </Panel>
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

function ResultStrip({ result }: { result: Result }) {
  const line = resultLine(result);
  return (
    <p className="rounded-2xl border border-line bg-surface-2 px-4 py-2.5 text-sm text-white/75">
      Last card: {result.reveal ? result.reveal.outcome : "—"}. {line ?? ""}
    </p>
  );
}

function ResultView({ result, onNext }: { result: Result; onNext: () => void }) {
  const line = resultLine(result);
  const out = result.meAlive && result.aliveAfter === false;
  const correct = result.pick && result.reveal ? result.pick.side === result.reveal.outcome : null;
  return (
    <div className="flex flex-col gap-3">
      {line && (
        <Panel>
          <p className={`text-lg font-semibold ${out ? "text-rug" : correct ? "text-run" : ""}`}>
            {out ? "You're out" : line}
          </p>
          {out && (
            <>
              <p className="text-sm text-white/70">{line}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onNext}
                  className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-ink"
                >
                  Keep watching
                </button>
                <Link
                  href="/royale"
                  className="rounded-full border border-line px-5 py-2.5 text-sm"
                >
                  Back to rooms
                </Link>
              </div>
            </>
          )}
        </Panel>
      )}
      {result.reveal ? (
        <RevealView
          card={result.card}
          reveal={result.reveal}
          correct={result.meAlive ? correct : null}
          onNext={onNext}
        />
      ) : (
        <Panel>
          <p className="text-sm text-white/70">
            {result.error
              ? `The answer for ${result.card.alias} did not load: ${result.error}`
              : `Loading the answer for ${result.card.alias}…`}
          </p>
          <button type="button" className="self-start underline" onClick={onNext}>
            Close
          </button>
        </Panel>
      )}
    </div>
  );
}

function EndPanel({
  room,
  me,
  feeBps,
}: {
  room: RoomState;
  me: RoomPlayer | null;
  feeBps: number | null;
}) {
  if (room.status === "cancelled")
    return (
      <Panel>
        <p className="text-lg font-semibold">Room cancelled</p>
        <p className="text-sm text-white/70">
          {me
            ? "Your entry goes back to your Beagly balance."
            : "Every entry goes back to its player."}
        </p>
        <Link
          href="/royale"
          className="self-start rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-ink"
        >
          Find another room
        </Link>
      </Panel>
    );
  const winners = room.players.filter((pl) => pl.alive);
  const won = !!me?.alive;
  return (
    <Panel>
      <p className={`text-2xl font-semibold ${won ? "text-run" : ""}`}>
        {won ? `You won ${tusdc(room.share)}` : "Room finished"}
      </p>
      <p className="text-sm text-white/70">
        {winners.length === 1
          ? `1 player was left standing and takes ${tusdc(room.share)}`
          : `${winners.length} players were left standing after ${room.round} rounds and get ${tusdc(room.share)} each`}{" "}
        from a pot of {tusdc(room.pot)}
        {feeBps !== null ? `, after a ${(feeBps / 100).toLocaleString("en-US")}% fee` : ""}.
      </p>
      {won && <p className="text-sm text-white/70">Your share is paid into your Beagly balance.</p>}
      <ul className="flex flex-col gap-1 text-sm">
        {winners.map((pl) => (
          <li key={pl.playerAccount} className="font-mono">
            {shortAddr(pl.wallet ?? pl.playerAccount)}
            {me?.playerAccount === pl.playerAccount ? " (you)" : ""}
          </li>
        ))}
      </ul>
      <Link
        href="/royale"
        className="self-start rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-ink"
      >
        Play another room
      </Link>
    </Panel>
  );
}

function PlayersList({ room, me }: { room: RoomState; me: RoomPlayer | null }) {
  const started = room.status !== "open";
  const alive = room.players.filter((pl) => pl.alive).length;
  return (
    <details className="rounded-2xl border border-line bg-surface-2 p-4 text-sm" open={!started}>
      <summary className="cursor-pointer font-semibold">
        Players ({started ? `${alive} still in of ${room.players.length}` : room.players.length})
      </summary>
      {room.players.length === 0 ? (
        <p className="mt-2 text-white/55">No one has joined yet.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-1.5">
          {room.players.map((pl) => (
            <li key={pl.playerAccount} className="flex items-center justify-between gap-2">
              <span className="font-mono">
                {shortAddr(pl.wallet ?? pl.playerAccount)}
                {me?.playerAccount === pl.playerAccount ? " (you)" : ""}
              </span>
              <span
                className={
                  !started ? "text-white/55" : pl.alive ? "text-run" : "text-white/40 line-through"
                }
              >
                {!started
                  ? "Joined"
                  : !pl.alive
                    ? "Out"
                    : room.phase === "picking" || room.phase === "revealing"
                      ? pl.committed
                        ? "Predicted"
                        : "Thinking"
                      : "In"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
