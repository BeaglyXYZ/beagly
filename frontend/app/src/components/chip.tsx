import type { ReactNode } from "react";

/** A small stat chip: a label and a value; a pulsing bar of the same size while the value is
 * unknown (null), so nothing moves when it arrives. */
export function Chip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 text-xs">
      <span className="text-white/50">{label}</span>
      {children === null ? (
        <span aria-hidden className="h-3 w-20 rounded-full bg-white/10 motion-safe:animate-pulse" />
      ) : (
        <span className="font-semibold tabular-nums">{children}</span>
      )}
    </span>
  );
}
