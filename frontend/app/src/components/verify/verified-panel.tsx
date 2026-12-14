"use client";

import type { Reveal } from "@beagly/shared";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { explorer } from "@/lib/env";
import { type VerifyResult, verifyReveal } from "@/lib/verify";

/**
 * "Verified on Solana" (issue #36): reads the CardSet's merkle_root from devnet with
 * @beagly/client, recomputes leaf → root in the browser from `reveal.proof` with @beagly/shared,
 * and shows whether they match, with Explorer links. No wallet needed.
 *
 * Collapsed by default. The check runs once, when the row first scrolls into view or is opened,
 * whichever comes first: one getAccountInfo call per reveal.
 */
export function VerifiedPanel({ reveal }: { reveal: Reveal }) {
  const key = `${reveal.setId}:${reveal.leafIndex}:${reveal.proof.root}`;
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ key: string; result: VerifyResult | "checking" } | null>(
    null,
  );
  const rowRef = useRef<HTMLElement>(null);
  const bodyId = useId();
  const current = state?.key === key ? state.result : null;

  const run = useCallback(() => {
    setState({ key, result: "checking" });
    verifyReveal(reveal).then(
      (result) => setState((s) => (s?.key === key ? { key, result } : s)),
      () => setState((s) => (s?.key === key ? { key, result: { status: "unreachable" } } : s)),
    );
  }, [key, reveal]);

  // Start once: when the row first comes into view, or when it is opened.
  useEffect(() => {
    if (current) return;
    if (open) {
      run();
      return;
    }
    const el = rowRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        run();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [current, open, run]);

  const status = current === null || current === "checking" ? "checking" : current.status;
  const badge = {
    checking: { text: "Checking", cls: "text-white/50" },
    match: { text: "Matches", cls: "text-run" },
    mismatch: { text: "Does not match", cls: "text-rug" },
    unreachable: { text: "Not checked", cls: "text-white/50" },
  }[status];
  const proof = reveal.proof;

  return (
    <section ref={rowRef} className="rounded-2xl border border-line bg-surface text-sm">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
      >
        <ShieldIcon className={status === "match" ? "text-run" : "text-white/60"} />
        <span className="flex-1 font-semibold">Verified on Solana</span>
        <span className={`text-xs font-medium ${badge.cls}`} aria-live="polite">
          {badge.text}
        </span>
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className={`size-4 shrink-0 fill-none stroke-white/50 stroke-2 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      <div
        id={bodyId}
        className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
      >
        <div className="overflow-hidden" inert={!open}>
          <div className="space-y-3 px-4 pb-4">
            <p className="text-white/60">
              The answer was locked on Solana before the card was shown, and your browser just
              checked it.
            </p>

            <Result result={current} onRetry={run} />

            {current &&
              current !== "checking" &&
              current.status !== "unreachable" &&
              current.leaf && (
                <ol className="space-y-1 rounded-xl border border-line bg-surface-2 p-3 font-mono text-xs">
                  <Step label="Card hash" hash={current.leaf} />
                  <li className="font-sans text-white/40">
                    {current.steps.length} {current.steps.length === 1 ? "step" : "steps"} up the
                    tree
                  </li>
                  <Step label="Your browser's root" hash={current.root} />
                  <Step
                    label="Root on Solana"
                    hash={current.onchainRoot}
                    ok={current.onchainRoot === current.root}
                  />
                </ol>
              )}

            {current &&
              current !== "checking" &&
              current.status === "mismatch" &&
              current.checks.some((c) => !c.ok) && (
                <ul className="space-y-1 text-xs text-rug">
                  {current.checks
                    .filter((c) => !c.ok)
                    .map((c) => (
                      <li key={c.label}>Failed: {c.label}</li>
                    ))}
                </ul>
              )}

            <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <a
                className="text-accent underline underline-offset-2"
                href={explorer("address", proof.cardSetAddress)}
                target="_blank"
                rel="noreferrer"
              >
                Card set account on Explorer
              </a>
              {proof.publishTx && (
                <a
                  className="text-accent underline underline-offset-2"
                  href={explorer("tx", proof.publishTx)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Publish transaction on Explorer
                </a>
              )}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function Result({
  result,
  onRetry,
}: {
  result: VerifyResult | "checking" | null;
  onRetry: () => void;
}) {
  if (result === null || result === "checking")
    return <p className="font-semibold text-white/60">Checking against Solana…</p>;
  if (result.status === "match")
    return <p className="font-semibold text-run">Matches the root on Solana</p>;
  if (result.status === "mismatch") return <p className="font-semibold text-rug">Does not match</p>;
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="font-semibold text-white/80">Couldn't reach Solana, try again</p>
      <button
        type="button"
        onClick={onRetry}
        className="shrink-0 rounded-full border border-line px-3 py-1 text-xs font-medium hover:bg-white/5"
      >
        Retry
      </button>
    </div>
  );
}

const short = (h: string) => `${h.slice(0, 6)}…${h.slice(-4)}`;

function Step({ label, hash, ok }: { label: string; hash: string | null; ok?: boolean }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <span className="font-sans text-white/60">{label}</span>
      <code
        title={hash ?? undefined}
        className={ok === undefined ? "text-white/90" : ok ? "text-run" : "text-rug"}
      >
        {hash ? short(hash) : "—"}
      </code>
    </li>
  );
}

function ShieldIcon({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`size-5 shrink-0 fill-none stroke-current stroke-2 ${className}`}
    >
      <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" />
      <path d="M8.5 12l2.5 2.5 4.5-5" />
    </svg>
  );
}
