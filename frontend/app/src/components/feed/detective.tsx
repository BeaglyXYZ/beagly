"use client";

import type { DisguisedCard, Hint } from "@beagly/shared";
import { useState } from "react";
import { BottomSheet } from "@/components/bottom-sheet";
import { ApiFailure, hints as loadHints } from "@/lib/api";
import { share } from "@/lib/format";

type State =
  | { s: "closed" }
  | { s: "loading" }
  | { s: "open"; hints: Hint[] }
  | { s: "error"; message: string };

/**
 * "Ask the Detective": statistics from cards that were already revealed, for the card in play
 * only. Never the answer: each hint says how often similar cards turned out RUG.
 */
export function Detective({ card, deal }: { card: DisguisedCard; deal?: string }) {
  const [state, setState] = useState<State>({ s: "closed" });
  const [cache, setCache] = useState<Hint[] | null>(null);

  const ask = async () => {
    if (cache) return setState({ s: "open", hints: cache });
    setState({ s: "loading" });
    try {
      const r = await loadHints(card.setId, card.leafIndex, deal ? { deal } : undefined);
      setCache(r.hints);
      setState({ s: "open", hints: r.hints });
    } catch (e) {
      setState({
        s: "error",
        message: e instanceof ApiFailure ? e.message : "Something went wrong.",
      });
    }
  };

  return (
    <>
      {/* A round button on the card's bottom-right corner, with the Detective's face. Hidden
          while the hints cover the card. */}
      {(state.s === "closed" || state.s === "loading") && (
        <button
          type="button"
          onClick={ask}
          // A tap here must not start dragging the card.
          onPointerDown={(e) => e.stopPropagation()}
          disabled={state.s === "loading"}
          aria-label={state.s === "loading" ? "The Detective is looking" : "Ask the Detective"}
          title="Ask the Detective"
          data-tour="detective"
          className="absolute right-4 -bottom-6 z-10 grid size-12 place-items-center rounded-full border border-white/12 bg-surface shadow-[0_10px_24px_-6px_rgb(0_0_0/0.7),inset_0_1px_0_rgb(255_255_255/0.1)] ring-2 ring-accent/40 transition-transform hover:scale-105 active:scale-95 disabled:cursor-wait motion-reduce:transition-none"
        >
          {state.s === "loading" ? (
            <span
              aria-hidden
              className="size-5 rounded-full border-2 border-accent/30 border-t-accent motion-safe:animate-spin"
            />
          ) : (
            // biome-ignore lint/performance/noImgElement: small static SVG
            <img src="/logo.svg" alt="" width={26} height={29} />
          )}
        </button>
      )}
      {(state.s === "open" || state.s === "error") && (
        <BottomSheet
          title="The Detective"
          peek="/detective/peek.webp"
          icon={
            // biome-ignore lint/performance/noImgElement: small static SVG
            <img src="/logo.svg" alt="" width={28} height={31} />
          }
          onClose={() => setState({ s: "closed" })}
        >
          {state.s === "error" ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-white/75">{state.message}</p>
              <button
                type="button"
                onClick={ask}
                className="h-10 rounded-full bg-cream px-4 text-sm font-semibold text-ink"
              >
                Try again
              </button>
            </div>
          ) : state.hints.length === 0 ? (
            <p className="text-sm text-white/75">No clues for this card yet. Trust your read.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {state.hints.map((h) => (
                <li key={h.feature} className="rounded-2xl bg-white/[0.04] p-4 text-sm">
                  <p className="text-white/85">{h.text}</p>
                  <div className="mt-3 flex items-center gap-3">
                    {/* Share of similar cards that were RUG. */}
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-run/25">
                      <div
                        className="h-full rounded-full bg-rug"
                        style={{ width: `${Math.round(h.bucketRugShare * 100)}%` }}
                      />
                    </div>
                    <p className="shrink-0 text-xs text-white/55">
                      {share(h.bucketRugShare)} of {h.bucketN.toLocaleString("en-US")} were RUG
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs text-white/45">
            Clues come from cards already revealed. They are odds, not the answer.
          </p>
        </BottomSheet>
      )}
    </>
  );
}
