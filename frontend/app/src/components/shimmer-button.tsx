import type { ButtonHTMLAttributes, CSSProperties } from "react";

type Tone = "rug" | "run" | "accent";

const TONES: Record<
  Tone,
  { shimmer: string; glow: string; ring: string; fill: string; text: string }
> = {
  // At rest: a dark face with a faint tint, coloured text, no glow. As the card is dragged toward
  // the side (--stamp-rug / --stamp-run, 0..1) the tint, rim and glow fill in and the text turns
  // white, so the side you are heading for lights up.
  rug: {
    shimmer: "rgb(255 93 93 / 0.9)",
    glow: "rgb(255 77 77 / calc(var(--stamp-rug, 0) * 0.75))",
    ring: "rgb(255 110 110 / calc(0.22 + var(--stamp-rug, 0) * 0.68))",
    fill: "linear-gradient(180deg, rgb(255 77 77 / calc(0.16 + var(--stamp-rug, 0) * 0.66)), rgb(230 50 60 / calc(0.06 + var(--stamp-rug, 0) * 0.6))), rgb(12 12 16 / 0.92)",
    text: "color-mix(in srgb, var(--rug), white calc(var(--stamp-rug, 0) * 100%))",
  },
  run: {
    shimmer: "rgb(61 220 151 / 0.9)",
    glow: "rgb(40 230 150 / calc(var(--stamp-run, 0) * 0.75))",
    ring: "rgb(90 235 170 / calc(0.22 + var(--stamp-run, 0) * 0.68))",
    fill: "linear-gradient(180deg, rgb(40 230 150 / calc(0.16 + var(--stamp-run, 0) * 0.66)), rgb(20 185 115 / calc(0.06 + var(--stamp-run, 0) * 0.6))), rgb(12 12 16 / 0.92)",
    text: "color-mix(in srgb, var(--run), white calc(var(--stamp-run, 0) * 100%))",
  },
  // For the moves between cards ("See the answer", "Next card"): accent light, no glow.
  accent: {
    shimmer: "rgb(255 181 71 / 0.95)",
    glow: "transparent",
    ring: "rgb(255 181 71 / 0.3)",
    fill: "linear-gradient(180deg, rgb(255 181 71 / 0.18), rgb(255 181 71 / 0.07)), rgb(12 12 16 / 0.92)",
    text: "var(--accent)",
  },
};

/**
 * A pill button with a light that runs around its edge (a rotating conic gradient seen through
 * a 1px gap). Used for the RUG and RUN calls, and in accent for "See the answer" and "Next
 * card". The RUG/RUN buttons are dim at rest and light up as the card is
 * dragged toward its side (`--stamp-rug` / `--stamp-run`, set by SwipeCard on the nearest
 * `[data-swipe-scope]`). The light stops for prefers-reduced-motion.
 */
export function ShimmerButton({
  tone,
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone: Tone }) {
  const t = TONES[tone];
  return (
    <button
      type="button"
      {...props}
      className={`group relative isolate overflow-hidden rounded-full font-bold transition-[scale,box-shadow] duration-150 hover:scale-[1.03] active:scale-95 motion-reduce:transition-none ${className}`}
      style={
        {
          // The ring colour shows in the 1px gap wherever the light is not.
          background: t.ring,
          color: t.text,
          boxShadow: `0 8px 32px ${t.glow}`,
          "--shimmer": t.shimmer,
        } as CSSProperties
      }
    >
      {/* The light: a square much larger than the button, spun around the button's centre. */}
      <span
        aria-hidden
        className="absolute top-1/2 left-1/2 aspect-square w-[260%] -translate-x-1/2 -translate-y-1/2 animate-[shimmer-spin_3.5s_linear_infinite] bg-[conic-gradient(from_225deg,transparent_0,var(--shimmer)_90deg,transparent_90deg)] motion-reduce:animate-none"
      />
      {/* The face, 1px in, so only a thin ring of the light shows. */}
      <span
        aria-hidden
        className="absolute inset-px rounded-full border border-white/[0.04] backdrop-blur"
        style={{ background: t.fill }}
      />
      <span className="relative z-10 flex h-full items-center justify-center gap-1.5">
        {children}
      </span>
    </button>
  );
}
