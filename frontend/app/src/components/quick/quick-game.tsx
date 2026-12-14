"use client";

import { findQuickDealPda, quickPayout, SIDE_RUG, SIDE_RUN } from "@beagly/client";
import type { DisguisedCard, Reveal, Side } from "@beagly/shared";
import { type Address, address as toAddress } from "@solana/kit";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Attribution } from "@/components/attribution";
import { BottomSheet } from "@/components/bottom-sheet";
import { CARD_SURFACE, CardFront } from "@/components/card/card-front";
import { Detective } from "@/components/feed/detective";
import { SwipeCard, type SwipeCardHandle } from "@/components/feed/swipe-card";
import { useReducedMotion } from "@/components/feed/use-reduced-motion";
import { SolanaLoader } from "@/components/loader/solana-loader";
import { RevealView } from "@/components/reveal/reveal-view";
import { ShimmerButton } from "@/components/shimmer-button";
import { usePlayer } from "@/components/wallet/use-player";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import { ApiFailure, practiceNext } from "@/lib/api";
import { tusdc } from "@/lib/format";
import {
  fetchDeal,
  fetchDealAt,
  fetchPlayer,
  gameConfig,
  isClosable,
  nowSecs,
  type QuickSet,
  quickSet,
  unpredicted,
} from "@/lib/solana/chain";
import {
  errorText,
  quickDealCards,
  relayDeal,
  relayPredict,
  revealWhenSettled,
} from "@/lib/solana/relay";
import { buildDealTx, buildPredictTx } from "@/lib/solana/tx";
import { QuickSetup } from "./quick-setup";

/** Cards per deal (the program allows 1–5). Small, so a skipped deal costs few cards. */
const DEAL_SIZE = 3;

interface InPlay {
  card: DisguisedCard;
  /** Position in the deal, what quick_predict takes. */
  cardIndex: number;
  deal: Address;
  stake: bigint;
  /** A card of this deal has been predicted already (onchain at load, or here since). */
  dealPlayed: boolean;
}

interface Settled {
  card: DisguisedCard;
  reveal: Reveal | null;
  correct: boolean;
  pnl: string;
  signature: string;
}

type Phase = "idle" | "dealing" | "playing" | "predicting" | "revealed";

// Skipped cards are never shown again: remembered per wallet as "deal:index".
const skippedKey = (wallet: string) => `beagly:quick-skipped:v1:${wallet}`;
const readSkipped = (wallet: string): string[] => {
  try {
    return JSON.parse(localStorage.getItem(skippedKey(wallet)) ?? "[]") as string[];
  } catch {
    return [];
  }
};
const addSkipped = (wallet: string, id: string) =>
  localStorage.setItem(
    skippedKey(wallet),
    JSON.stringify([...readSkipped(wallet), id].slice(-200)),
  );

/** The Quick set, payouts and preview card once loaded, kept for the next visit to this screen. */
const loaded: {
  set: QuickSet | null;
  payout: { RUG: bigint; RUN: bigint } | null;
  preview: DisguisedCard | null;
  queue: { wallet: string; items: InPlay[] } | null;
} = {
  set: null,
  payout: null,
  preview: null,
  queue: null,
};

/**
 * Quick mode (#33): deal cards from the Quick set, predict RUG or RUN with the session key
 * (relayed, no popup, no SOL), then the reveal once the relayer's settle tx is on Solana.
 * Skipping a card sends nothing and moves no money.
 */
export function QuickGame() {
  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  // Start from what an earlier visit loaded, so the chips do not flash "—" on the way back.
  const [set, setSet] = useState<QuickSet | null>(loaded.set);
  const [payout, setPayout] = useState<{ RUG: bigint; RUN: bigint } | null>(loaded.payout);
  // The cards dealt and not yet played, kept between visits to this screen (per wallet), so coming
  // back shows them at once instead of looking them up on Solana again.
  const kept = w.address && loaded.queue?.wallet === w.address ? loaded.queue.items : null;
  const [phase, setPhase] = useState<Phase>(kept?.length ? "playing" : "idle");
  const [queue, setQueue] = useState<InPlay[]>(kept ?? []);
  useEffect(() => {
    if (w.address) loaded.queue = { wallet: w.address, items: queue };
  }, [w.address, queue]);
  const [settled, setSettled] = useState<Settled | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A note, not an error (shown in the accent colour): what to do next. */
  const [notice, setNotice] = useState<string | null>(null);
  // Already known from an earlier visit: no need to look for an open deal again.
  const resumed = useRef(kept !== null);
  /** The check for an open deal from before is over (found one or not). */
  const [resumeDone, setResumeDone] = useState(kept !== null);
  const reduced = useReducedMotion();

  useEffect(() => {
    let live = true;
    Promise.all([quickSet(), gameConfig()])
      .then(([s, c]) => {
        if (!live) return;
        const pay = {
          RUG: quickPayout(s.stake, SIDE_RUG, s.pRugBps, c.houseEdgeBps),
          RUN: quickPayout(s.stake, SIDE_RUN, s.pRugBps, c.houseEdgeBps),
        };
        loaded.set = s;
        loaded.payout = pay;
        setSet(s);
        setPayout(pay);
      })
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, []);

  /** The deal's unpredicted cards; skipped ones left out unless `withSkipped`. */
  const loadDeal = useCallback(
    async (deal: Address, withSkipped = false) => {
      if (!w.address) return [];
      const [res, d] = await Promise.all([quickDealCards(deal), fetchDealAt(deal)]);
      if (!d) return [];
      const skipped = new Set(readSkipped(w.address));
      const open = unpredicted(d.data);
      const dealPlayed = open.length < d.data.count;
      const items: InPlay[] = [];
      for (const i of open) {
        if (!withSkipped && skipped.has(`${deal}:${i}`)) continue;
        const card = res.cards.find((c) => c.leafIndex === d.data.cards[i]);
        if (card) items.push({ card, cardIndex: i, deal, stake: d.data.stake, dealPlayed });
      }
      return items;
    },
    [w.address],
  );

  const ready = p.player !== null && p.sessionStatus === "active" && p.session !== null;

  // Pick up an open deal from before (reload, other tab): its unpredicted, unskipped cards.
  useEffect(() => {
    if (!ready || resumed.current || !p.player) return;
    resumed.current = true;
    const seq = p.player.data.dealSeq;
    if (seq === 0n) {
      setResumeDone(true);
      return;
    }
    void (async () => {
      try {
        const last = await fetchDeal(p.player!.address, seq - 1n);
        if (!last || Number(last.data.expiresAt) <= nowSecs()) return;
        const items = await loadDeal(last.address);
        if (items.length) {
          setQueue(items);
          setPhase("playing");
        }
      } catch {
        // Nothing to resume: the player deals new cards.
      } finally {
        setResumeDone(true);
      }
    })();
  }, [ready, p.player, loadDeal]);

  const dealCards = async () => {
    if (!w.address || !p.session || !p.relayer || !set) return;
    setPhase("dealing");
    setError(null);
    try {
      const owner = toAddress(w.address);
      const send = async (withClose: boolean) => {
        const fresh = await fetchPlayer(owner);
        if (!fresh) throw new Error("No player account yet. Deposit first.");
        const seq = fresh.data.dealSeq;
        let close: Address | undefined;
        if (withClose)
          for (let s = seq - 1n; s >= 0n && s >= seq - 3n; s--) {
            const d = await fetchDeal(fresh.address, s);
            if (d && isClosable(d.data)) {
              close = d.address;
              break;
            }
          }
        const [quickDeal] = await findQuickDealPda(fresh.address, seq);
        const tx = await buildDealTx({
          session: p.session!,
          relayer: p.relayer!,
          playerAccount: fresh.address,
          cardSet: set.address,
          quickDeal,
          count: DEAL_SIZE,
          close,
        });
        return relayDeal(tx);
      };
      let r: Awaited<ReturnType<typeof relayDeal>>;
      try {
        r = await send(true);
      } catch (e) {
        // The request landed but the draw did not: a second request finishes that deal.
        if (!(e instanceof ApiFailure) || e.code !== "deal_not_drawn") throw e;
        r = await send(false);
      }
      const items = await loadDeal(toAddress(r.deal));
      setQueue(items);
      setPhase(items.length ? "playing" : "idle");
      if (!items.length) setError("This deal had no cards left to show. Deal again.");
    } catch (e) {
      // The last deal still has no prediction (its cards were skipped here earlier): bring its
      // cards back so the player can call one.
      if (e instanceof ApiFailure && e.code === "last_deal_unplayed" && p.player) {
        try {
          const fresh = await fetchPlayer(toAddress(w.address));
          const seq = fresh?.data.dealSeq ?? 0n;
          const last = fresh && seq > 0n ? await fetchDeal(fresh.address, seq - 1n) : null;
          const items = last ? await loadDeal(last.address, true) : [];
          if (items.length) {
            setQueue(items);
            setPhase("playing");
            setError(null);
            setNotice("Your last deal is still open. Call one of its cards, then deal again.");
            return;
          }
        } catch {
          // Fall through to the plain message.
        }
      }
      setError(errorText(e));
      setPhase("idle");
    }
  };

  const current = queue[0];

  /** Sends the call; true once it is on Solana (the card then stays gone). */
  const predict = async (side: Side): Promise<boolean> => {
    if (!current || !p.session || !p.relayer || !p.player || !set) return false;
    setPhase("predicting");
    setError(null);
    let signature = "";
    try {
      const tx = await buildPredictTx({
        session: p.session,
        relayer: p.relayer,
        playerAccount: p.player.address,
        quickDeal: current.deal,
        cardSet: set.address,
        cardIndex: current.cardIndex,
        side,
      });
      const r = await relayPredict(tx);
      signature = r.signature;
      const pnl = (BigInt(r.credited) - current.stake).toString();
      let reveal: Reveal | null = null;
      try {
        reveal = (await revealWhenSettled(r.setId, r.leafIndex)).reveal;
      } catch (e) {
        setError(`Your prediction is settled, but the reveal did not load: ${errorText(e)}`);
      }
      setNotice(null);
      // The deal now has a prediction: its other cards may be skipped freely.
      setQueue((q) => q.map((x) => (x.deal === current.deal ? { ...x, dealPlayed: true } : x)));
      setSettled({ card: current.card, reveal, correct: r.correct, pnl, signature });
      setPhase("revealed");
      void p.refresh();
      return true;
    } catch (e) {
      setError(errorText(e));
      // A prediction that landed (settle failed) or was already made is no longer playable.
      const gone =
        e instanceof ApiFailure &&
        ["settle_failed", "already_predicted", "deal_not_open"].includes(e.code);
      if (gone) setQueue((q) => q.slice(1));
      setPhase(gone && queue.length <= 1 ? "idle" : "playing");
      void p.refresh();
      return false;
    }
  };

  const retryReveal = async () => {
    if (!settled) return;
    setError(null);
    try {
      const r = await revealWhenSettled(settled.card.setId, settled.card.leafIndex);
      setSettled({ ...settled, reveal: r.reveal });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const next = () => {
    const rest = queue.slice(1);
    setQueue(rest);
    setSettled(null);
    setError(null);
    setPhase(rest.length ? "playing" : "idle");
  };

  // The relayer refuses a new deal while the last one has no prediction ("last_deal_unplayed"), so
  // the last card of an unplayed deal cannot be skipped: it would leave the player stuck.
  const lastOfUnplayed =
    !!current && !current.dealPlayed && queue.filter((x) => x.deal === current.deal).length === 1;
  const skip = () => {
    if (!current || !w.address) return;
    if (lastOfUnplayed) {
      setError("Call at least one card of each deal. You can skip the others.");
      return;
    }
    addSkipped(w.address, `${current.deal}:${current.cardIndex}`);
    next();
  };

  // Keyboard: ← RUG, → RUN (the card flies as if swiped), ↓ skip. Not while a sheet is open.
  const swipeRef = useRef<SwipeCardHandle | null>(null);
  const skipRef = useRef(skip);
  useEffect(() => {
    skipRef.current = skip;
  });
  useEffect(() => {
    if (phase !== "playing") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (document.querySelector("[aria-modal='true']")) return;
      if (e.key === "ArrowLeft") swipeRef.current?.fling("RUG");
      else if (e.key === "ArrowRight") swipeRef.current?.fling("RUN");
      else if (e.key === "ArrowDown") skipRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  const balance = p.player?.data.balance ?? null;
  const stake = set?.stake ?? null;
  const stakeText = set ? tusdc(set.stake.toString()) : "—";
  const connected = Boolean(w.connected && w.address);
  // Playable once connected, with a live session key in this browser and enough in Beagly (or
  // cards already dealt).
  const playable =
    connected &&
    ready &&
    (queue.length > 0 ||
      phase !== "idle" ||
      (balance !== null && stake !== null && balance >= stake));

  // Known: the wallet's silent reconnect is over and, if connected, its account has been read at
  // least once. Before that nothing about setup is shown, so the sheet does not flash open.
  const known = w.ready && (!connected || p.balances !== null || p.error !== null);
  // The setup sheet: open while Quick is not playable, closed by itself once it is.
  const [setup, setSetup] = useState(false);
  useEffect(() => {
    // Not while the account is being (re)read: the sheet only opens on a fresh answer, so a
    // screen opened again from another tab never flashes it.
    if (!known || (connected && p.loading)) return;
    setSetup(!playable);
  }, [playable, known, connected, p.loading]);

  // Behind the setup sheet: the real Quick screen with a real card (from the Practice deck) as a
  // preview, so the player sees what they are setting up for.
  // One card per visit to the app (kept for the next time Quick opens): never swapped mid-view.
  const [preview, setPreview] = useState<DisguisedCard | null>(loaded.preview);
  useEffect(() => {
    if (playable || preview) return;
    let live = true;
    practiceNext()
      .then((r) => {
        loaded.preview ??= r.card;
        if (live) setPreview(loaded.preview);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [playable, preview]);

  // Still finding out what to show: until then the screen keeps the game's shape (a card
  // placeholder and RUG/RUN, both inert), so no other screen flashes by on the way in.
  const booting = !known || (connected && ready && !resumeDone && phase === "idle");

  const shown = current && (phase === "playing" || phase === "predicting") ? current : null;
  // The preview card only once it is clear the player needs setup (never flashed at a player who
  // can already play).
  const card = shown?.card ?? (!playable && known && !booting ? preview : null);

  return (
    <div data-swipe-scope className="flex flex-1 flex-col gap-2.5 px-4 pt-1">
      {/* Balance and stake, always in view. A soft placeholder while unknown, never a jump. */}
      <div className="flex items-center gap-2">
        <Chip label="Balance">
          {!connected ? "—" : balance !== null ? tusdc(balance.toString()) : null}
        </Chip>
        <Chip label="Stake">{set ? stakeText : null}</Chip>
      </div>

      <div className="relative flex flex-col">
        {card ? (
          <SwipeCard
            key={shown ? `${shown.deal}:${shown.cardIndex}` : "preview"}
            ref={swipeRef}
            onSwipe={predict}
            disabled={!shown || phase !== "playing"}
            reducedMotion={reduced}
          >
            <CardFront card={card} />
            {shown && phase === "playing" && <Detective card={shown.card} deal={shown.deal} />}
          </SwipeCard>
        ) : playable && !booting ? (
          <DealPanel stakeText={stakeText} />
        ) : (
          <CardPlaceholder />
        )}
      </div>

      {/* Card at the top, the calls at the bottom by the tab bar. */}
      <div className="min-h-0 flex-1" aria-hidden />

      {error ? (
        <p role="alert" className="text-center text-sm text-rug">
          {error}
        </p>
      ) : (
        notice && (
          <p role="status" className="text-center text-sm text-accent">
            {notice}
          </p>
        )
      )}

      {shown || booting || (!playable && setup) ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            {(["RUG", "RUN"] as const).map((side) => (
              <ShimmerButton
                key={side}
                tone={side === "RUG" ? "rug" : "run"}
                disabled={!shown || phase !== "playing"}
                onClick={() => swipeRef.current?.fling(side)}
                aria-label={`Predict ${side}`}
                className="h-12 disabled:cursor-not-allowed"
              >
                <span className="flex flex-col items-center leading-tight">
                  {side}
                  <span className="text-[0.625rem] font-medium opacity-70">
                    {payout ? `returns ${tusdc(payout[side].toString())}` : "\u00a0"}
                  </span>
                </span>
              </ShimmerButton>
            ))}
          </div>
          <p className="text-center text-[0.6875rem] text-white/45">
            Swipe the card left or right.{" "}
            {lastOfUnplayed ? (
              "Call this one: each deal needs at least one call."
            ) : (
              <>
                <button
                  type="button"
                  onClick={skip}
                  disabled={!shown || phase !== "playing"}
                  className="font-medium text-white/70 underline decoration-white/25 underline-offset-2 hover:text-white disabled:no-underline"
                >
                  Skip it
                </button>{" "}
                at no cost.
              </>
            )}
          </p>
        </>
      ) : playable ? (
        <ShimmerButton
          tone="accent"
          onClick={() => void dealCards()}
          disabled={phase === "dealing" || !set}
          className="h-12"
        >
          {phase === "dealing" ? "Drawing cards on Solana…" : `Deal ${DEAL_SIZE} cards`}
        </ShimmerButton>
      ) : (
        <ShimmerButton tone="accent" onClick={() => setSetup(true)} className="h-12">
          Set up Quick
        </ShimmerButton>
      )}
      <Attribution />

      {/* Waits on Solana: the landing's loader over the screen. */}
      {phase === "predicting" && <SolanaLoader label="Settling on Solana…" />}
      {phase === "dealing" && <SolanaLoader label="Drawing cards on Solana…" />}

      {setup && !playable && known && (
        <BottomSheet
          title="Play Quick"
          peek="/modes/quick.webp"
          peekRatio={1152 / 928}
          peekCut={0.56}
          peekWidth={150}
          peekFront={false}
          onClose={() => setSetup(false)}
        >
          <p className="mb-3 text-sm text-white/60">
            Predict RUG or RUN with test tUSDC. A right call pays out at once. It's free and has no
            real value.
          </p>
          <QuickSetup player={p} stake={stake} />
        </BottomSheet>
      )}

      {phase === "revealed" && settled && (
        <BottomSheet title="The answer" peek="/detective/peek.webp" onClose={next}>
          {(close) =>
            settled.reveal ? (
              <RevealView
                card={settled.card}
                reveal={settled.reveal}
                correct={settled.correct}
                pnl={settled.pnl}
                onNext={close}
              />
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-lg font-semibold">
                  {settled.correct ? "Right call" : "Not this time"}, {tusdc(settled.pnl, true)}
                </p>
                <button
                  type="button"
                  className="self-start text-sm underline"
                  onClick={() => void retryReveal()}
                >
                  Load the answer again
                </button>
                <ShimmerButton tone="accent" onClick={close} className="h-12 w-full">
                  Next card
                </ShimmerButton>
              </div>
            )
          }
        </BottomSheet>
      )}
    </div>
  );
}

/** A chip with a label and a value; a pulsing bar of the same size while the value is unknown. */
function Chip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 text-xs">
      <span className="text-white/50">{label}</span>
      {children === null ? (
        <span aria-hidden className="h-3 w-20 rounded-full bg-white/10 motion-safe:animate-pulse" />
      ) : (
        <span className="min-w-20 font-semibold tabular-nums">{children}</span>
      )}
    </span>
  );
}

/** Where the card will be, while the first one loads: same size, so nothing below moves. */
function CardPlaceholder() {
  return <div aria-hidden className={`h-[344px] motion-safe:animate-pulse ${CARD_SURFACE}`} />;
}

/** Before a deal: what a deal is and what it costs. */
function DealPanel({ stakeText }: { stakeText: string }) {
  return (
    <div className={`flex flex-col items-center gap-3 px-6 py-10 text-center ${CARD_SURFACE}`}>
      {/* A small fan of three cards. */}
      <div aria-hidden className="relative h-20 w-24">
        {[-14, 0, 14].map((r, i) => (
          <span
            key={r}
            className="absolute top-1 left-1/2 h-[74px] w-[54px] rounded-xl border border-white/15 bg-surface shadow-lg"
            style={{
              translate: "-50% 0",
              rotate: `${r}deg`,
              transformOrigin: "50% 120%",
              zIndex: i,
              background: i === 1 ? "rgb(255 181 71 / 0.18)" : undefined,
            }}
          />
        ))}
      </div>
      <h2 className="text-xl font-semibold">Ready for a deal?</h2>
      <p className="max-w-xs text-sm text-white/60">
        {DEAL_SIZE} cards, drawn at random on Solana. Each call stakes {stakeText}.
      </p>
    </div>
  );
}
