"use client";

import type { DisguisedCard, Reveal, Side } from "@beagly/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiFailure, practiceNext, practicePredict } from "@/lib/api";
import { markSeen, seen } from "@/lib/seen";

export const PRACTICE_SET = 1;
/** Cards loaded ahead of the one on screen, so scrolling to the next one is instant. */
const AHEAD = 2;

export type SlotPhase = "play" | "calling" | "revealed" | "skipped";

export interface Slot {
  card: DisguisedCard;
  phase: SlotPhase;
  result?: { reveal: Reveal; correct: boolean };
}

const message = (e: unknown) => (e instanceof ApiFailure ? e.message : "Something went wrong.");

/**
 * The Practice deck behind the feed: the cards loaded so far, what happened to each, and the
 * prefetch of the next cards. A card scrolled past without a call is skipped: it is marked seen
 * in this browser and never comes back (issue #31).
 */
export function usePracticeDeck() {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [active, setActive] = useState(0);
  const [exhausted, setExhausted] = useState(false);
  const [tailError, setTailError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const loading = useRef(false);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  // Keep AHEAD cards loaded past the one on screen, one request at a time (no duplicates).
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick re-runs it after each load
  useEffect(() => {
    if (loading.current || exhausted || tailError) return;
    if (slots.length - 1 - active >= AHEAD) return;
    loading.current = true;
    const exclude = new Set(seen(PRACTICE_SET));
    for (const s of slotsRef.current) exclude.add(s.card.leafIndex);
    practiceNext([...exclude])
      .then((r) => {
        setSlots((prev) =>
          prev.some((s) => s.card.leafIndex === r.card.leafIndex)
            ? prev
            : [...prev, { card: r.card, phase: "play" }],
        );
      })
      .catch((e: unknown) => {
        if (e instanceof ApiFailure && e.status === 404 && e.code === "no_cards")
          setExhausted(true);
        else setTailError(message(e));
      })
      .finally(() => {
        loading.current = false;
        setTick((t) => t + 1);
      });
  }, [slots.length, active, exhausted, tailError, tick]);

  /** The slide on screen changed. Every card in play that was scrolled past is skipped. */
  const activeRef = useRef(0);
  const show = useCallback((index: number) => {
    const prev = activeRef.current;
    if (index === prev) return;
    activeRef.current = index;
    setActive(index);
    if (index < prev) return;
    const passed = new Set<number>();
    for (const s of slotsRef.current.slice(prev, index)) {
      if (s.phase !== "play") continue;
      markSeen(s.card.setId, s.card.leafIndex);
      passed.add(s.card.leafIndex);
    }
    if (passed.size)
      setSlots((all) =>
        all.map((s) =>
          passed.has(s.card.leafIndex) && s.phase === "play" ? { ...s, phase: "skipped" } : s,
        ),
      );
  }, []);

  const patch = useCallback(
    (leafIndex: number, next: Partial<Slot>) =>
      setSlots((all) => all.map((s) => (s.card.leafIndex === leafIndex ? { ...s, ...next } : s))),
    [],
  );

  /** RUG or RUN on a card. Resolves to an error message, or null when the reveal is in. */
  const predict = useCallback(
    async (card: DisguisedCard, side: Side): Promise<string | null> => {
      patch(card.leafIndex, { phase: "calling" });
      try {
        const r = await practicePredict(card.setId, card.leafIndex, side);
        markSeen(card.setId, card.leafIndex);
        patch(card.leafIndex, {
          phase: "revealed",
          result: { reveal: r.reveal, correct: r.correct },
        });
        return null;
      } catch (e) {
        patch(card.leafIndex, { phase: "play" });
        return message(e);
      }
    },
    [patch],
  );

  const retry = useCallback(() => setTailError(null), []);

  return { slots, active, show, predict, exhausted, tailError, retry };
}
