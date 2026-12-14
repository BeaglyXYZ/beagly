"use client";

import { findQuickDealPda, quickPayout, SIDE_RUG, SIDE_RUN } from "@beagly/client";
import type { DisguisedCard, Reveal, Side } from "@beagly/shared";
import { type Address, address as toAddress } from "@solana/kit";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Attribution } from "@/components/attribution";
import { CardFront } from "@/components/card/card-front";
import { RevealView } from "@/components/reveal/reveal-view";
import { usePlayer } from "@/components/wallet/use-player";
import { WalletBar } from "@/components/wallet/wallet-gate";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import { ApiFailure } from "@/lib/api";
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

/** Cards per deal (the program allows 1–5). Small, so a skipped deal costs few cards. */
const DEAL_SIZE = 3;

interface InPlay {
  card: DisguisedCard;
  /** Position in the deal, what quick_predict takes. */
  cardIndex: number;
  deal: Address;
  stake: bigint;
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

/**
 * Quick mode (#33): deal cards from the Quick set, predict RUG or RUN with the session key
 * (relayed, no popup, no SOL), then the reveal once the relayer's settle tx is on Solana.
 * Skipping a card sends nothing and moves no money.
 */
export function QuickGame() {
  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  const [set, setSet] = useState<QuickSet | null>(null);
  const [payout, setPayout] = useState<{ RUG: bigint; RUN: bigint } | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [queue, setQueue] = useState<InPlay[]>([]);
  const [settled, setSettled] = useState<Settled | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resumed = useRef(false);

  useEffect(() => {
    let live = true;
    Promise.all([quickSet(), gameConfig()])
      .then(([s, c]) => {
        if (!live) return;
        setSet(s);
        setPayout({
          RUG: quickPayout(s.stake, SIDE_RUG, s.pRugBps, c.houseEdgeBps),
          RUN: quickPayout(s.stake, SIDE_RUN, s.pRugBps, c.houseEdgeBps),
        });
      })
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, []);

  const loadDeal = useCallback(
    async (deal: Address) => {
      if (!w.address) return [];
      const [res, d] = await Promise.all([quickDealCards(deal), fetchDealAt(deal)]);
      if (!d) return [];
      const skipped = new Set(readSkipped(w.address));
      const items: InPlay[] = [];
      for (const i of unpredicted(d.data)) {
        if (skipped.has(`${deal}:${i}`)) continue;
        const card = res.cards.find((c) => c.leafIndex === d.data.cards[i]);
        if (card) items.push({ card, cardIndex: i, deal, stake: d.data.stake });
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
    if (seq === 0n) return;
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
      setError(errorText(e));
      setPhase("idle");
    }
  };

  const current = queue[0];

  const predict = async (side: Side) => {
    if (!current || !p.session || !p.relayer || !p.player || !set) return;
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
      setSettled({ card: current.card, reveal, correct: r.correct, pnl, signature });
      setPhase("revealed");
      void p.refresh();
    } catch (e) {
      setError(errorText(e));
      // A prediction that landed (settle failed) or was already made is no longer playable.
      const gone =
        e instanceof ApiFailure &&
        ["settle_failed", "already_predicted", "deal_not_open"].includes(e.code);
      if (gone) setQueue((q) => q.slice(1));
      setPhase(gone && queue.length <= 1 ? "idle" : "playing");
      void p.refresh();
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

  const skip = () => {
    if (!current || !w.address) return;
    addSkipped(w.address, `${current.deal}:${current.cardIndex}`);
    next();
  };

  // Keyboard: ← RUG, → RUN, ↓ skip.
  const keys = useRef({ predict, skip });
  keys.current = { predict, skip };
  useEffect(() => {
    if (phase !== "playing") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowLeft") void keys.current.predict("RUG");
      else if (e.key === "ArrowRight") void keys.current.predict("RUN");
      else if (e.key === "ArrowDown") keys.current.skip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  const balance = p.player?.data.balance ?? null;
  const stakeText = set ? tusdc(set.stake.toString()) : "—";

  const header = (
    <div className="flex flex-col gap-2">
      <WalletBar />
      <div className="flex items-center justify-between rounded-2xl border border-line bg-surface-2 px-4 py-2.5 text-sm">
        <span>
          <span className="text-white/55">Balance </span>
          <span className="font-semibold">
            {balance === null ? "—" : tusdc(balance.toString())}
          </span>
        </span>
        <span>
          <span className="text-white/55">Stake per card </span>
          <span className="font-semibold">{stakeText}</span>
        </span>
      </div>
    </div>
  );

  if (p.loading && !p.balances)
    return (
      <div className="flex flex-col gap-4 px-4 py-4">
        {header}
        <p className="py-10 text-center text-sm text-white/60">Reading your account on Solana…</p>
      </div>
    );

  if (
    !ready ||
    (balance !== null && set && balance < set.stake && phase === "idle" && !queue.length)
  )
    return (
      <div className="flex flex-col gap-4 px-4 py-4">
        {header}
        <section className="flex flex-col gap-3 rounded-3xl border border-line bg-surface-2 p-5">
          <h1 className="text-2xl font-semibold">Quick</h1>
          <p className="text-sm text-white/70">
            Predict RUG or RUN on real tokens with test tUSDC. Each card has a fixed stake (
            {stakeText}). A right call pays out right away; a skipped card costs nothing.
          </p>
          <p className="text-sm text-white/70">
            {!p.player
              ? "First get free test tUSDC and deposit it. You sign once; after that there are no wallet popups and you need no SOL."
              : p.sessionStatus !== "active"
                ? p.sessionStatus === "elsewhere"
                  ? "Your session key is in another browser. Renew it here to play."
                  : "Your session key is missing or expired. Renew it to play."
                : "Your Beagly balance is below one card's stake. Deposit more test tUSDC."}
          </p>
          <Link
            href="/me"
            className="self-start rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-ink"
          >
            Go to wallet settings
          </Link>
          {p.error && <p className="text-sm text-rug">{p.error}</p>}
        </section>
      </div>
    );

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      {header}

      {phase === "revealed" && settled ? (
        settled.reveal ? (
          <RevealView
            card={settled.card}
            reveal={settled.reveal}
            correct={settled.correct}
            pnl={settled.pnl}
            onNext={next}
          />
        ) : (
          <section className="flex flex-col gap-3 rounded-3xl border border-line bg-surface-2 p-5">
            <p className="text-lg font-semibold">
              {settled.correct ? "Right call" : "Not this time"}, {tusdc(settled.pnl, true)}
            </p>
            <button type="button" className="underline" onClick={() => void retryReveal()}>
              Load the reveal again
            </button>
            <button type="button" className="underline" onClick={next}>
              Next card
            </button>
          </section>
        )
      ) : current && (phase === "playing" || phase === "predicting") ? (
        <>
          <CardFront card={current.card} />
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <button
              type="button"
              disabled={phase !== "playing"}
              onClick={() => void predict("RUG")}
              className="rounded-full bg-rug py-3.5 text-base font-bold text-ink transition-opacity disabled:opacity-50"
            >
              ← RUG
            </button>
            <button
              type="button"
              disabled={phase !== "playing"}
              onClick={skip}
              className="rounded-full border border-line px-4 py-3.5 text-sm text-white/70 disabled:opacity-50"
            >
              Skip
            </button>
            <button
              type="button"
              disabled={phase !== "playing"}
              onClick={() => void predict("RUN")}
              className="rounded-full bg-run py-3.5 text-base font-bold text-ink transition-opacity disabled:opacity-50"
            >
              RUN →
            </button>
          </div>
          <p className="text-center text-xs text-white/55" aria-live="polite">
            {phase === "predicting"
              ? "Sending your prediction to Solana…"
              : payout
                ? `Stake ${stakeText}. A right RUG call returns ${tusdc(payout.RUG.toString())}, a right RUN call ${tusdc(payout.RUN.toString())}. Skip costs nothing.`
                : `Stake ${stakeText}. Skip costs nothing.`}
          </p>
          <Attribution />
        </>
      ) : (
        <section className="flex flex-col items-center gap-3 rounded-3xl border border-line bg-surface-2 p-6 text-center">
          <h1 className="text-xl font-semibold">Ready for a deal?</h1>
          <p className="text-sm text-white/65">
            {DEAL_SIZE} cards, drawn at random on Solana. Each prediction stakes {stakeText}.
          </p>
          <button
            type="button"
            disabled={phase === "dealing" || !set}
            onClick={() => void dealCards()}
            className="rounded-full bg-accent px-6 py-3 font-semibold text-ink disabled:opacity-50"
          >
            {phase === "dealing" ? "Drawing cards on Solana…" : "Deal cards"}
          </button>
        </section>
      )}

      {error && (
        <p role="alert" className="text-sm text-rug">
          {error}
        </p>
      )}
    </div>
  );
}
