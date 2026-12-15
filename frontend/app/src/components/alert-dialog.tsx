"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { AlertTriangle, Info } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePageLayer } from "@/components/under-bar";
import { reducedMotion } from "@/lib/prefs";

type Tone = "error" | "warning";

const TONES: Record<Tone, { icon: typeof Info; ring: string; title: string }> = {
  error: {
    icon: AlertTriangle,
    ring: "bg-rug/12 text-rug ring-rug/30",
    title: "Something went wrong",
  },
  warning: {
    icon: Info,
    ring: "bg-accent/12 text-accent ring-accent/30",
    title: "Heads up",
  },
};

/**
 * Every error and warning in the app: a dialog in the middle of the screen over a dimmed
 * backdrop, portalled to the app screen (`[data-app-screen]`, else the body) above sheets and
 * loaders. Closes with OK, a tap on the backdrop or Escape (an Escape here never also closes the
 * sheet below). An optional action (e.g. "Try again") runs and closes. Instant for reduced motion.
 */
export function AlertDialog({
  message,
  title,
  tone = "error",
  action,
  cancel = true,
  onClose,
}: {
  message: string;
  title?: string;
  tone?: Tone;
  action?: { label: string; run: () => void };
  /** With an action, also show Close. Off when closing and the action do the same. */
  cancel?: boolean;
  onClose: () => void;
}) {
  const [host, setHost] = useState<Element | null>(null);
  const layer = usePageLayer();
  const scope = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const titleId = useId();
  const t = TONES[tone];
  const Icon = t.icon;

  useEffect(() => {
    setHost(document.querySelector("[data-app-screen]") ?? document.body);
  }, []);

  const still = () => reducedMotion();

  useGSAP(
    () => {
      if (!box.current || !backdrop.current) return;
      ok.current?.focus();
      if (still()) return;
      gsap.from(backdrop.current, { autoAlpha: 0, duration: 0.2, ease: "power1.out" });
      gsap.from(box.current, { autoAlpha: 0, scale: 0.92, duration: 0.28, ease: "power3.out" });
    },
    { scope, dependencies: [host] },
  );

  const { contextSafe } = useGSAP({ scope });
  const close = contextSafe((then?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    const done = () => {
      onClose();
      then?.();
    };
    if (still() || !box.current || !backdrop.current) return done();
    gsap.to(backdrop.current, { autoAlpha: 0, duration: 0.18, ease: "power1.in" });
    gsap.to(box.current, {
      autoAlpha: 0,
      scale: 0.96,
      duration: 0.18,
      ease: "power1.in",
      onComplete: done,
    });
  });

  useEffect(() => {
    // Capture, and stop it, so a sheet under this dialog does not close with it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);

  if (!host) return null;
  return createPortal(
    <div
      ref={scope}
      className={`${layer.className} z-[80] grid place-items-center p-6`}
      style={layer.under ? { ...layer.style, paddingBottom: 24 + layer.under } : undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
    >
      <div
        ref={backdrop}
        aria-hidden
        onClick={() => close()}
        className="absolute inset-0 bg-black/60 backdrop-blur-[3px]"
      />
      <div
        ref={box}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative w-full max-w-[19rem] rounded-[1.75rem] border border-white/10 bg-surface p-5 text-center shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_32px_64px_-16px_rgb(0_0_0/0.9)]"
      >
        <span className={`mx-auto grid size-12 place-items-center rounded-full ring-1 ${t.ring}`}>
          <Icon size={22} aria-hidden />
        </span>
        <h2 id={titleId} className="mt-3 text-base font-semibold">
          {title ?? t.title}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-white/65">{message}</p>
        <div className={`mt-5 grid gap-2 ${action && cancel ? "grid-cols-2" : ""}`}>
          {action && cancel && (
            <button
              type="button"
              onClick={() => close()}
              className="h-11 rounded-full border border-white/12 bg-white/[0.04] text-sm font-semibold transition-colors hover:bg-white/[0.08]"
            >
              Close
            </button>
          )}
          <button
            ref={ok}
            type="button"
            onClick={() => close(action?.run)}
            className="h-11 rounded-full bg-accent text-sm font-semibold text-ink transition-transform active:scale-[0.98] motion-reduce:transition-none"
          >
            {action?.label ?? "OK"}
          </button>
        </div>
      </div>
    </div>,
    layer.under ? document.body : host,
  );
}

/**
 * An AlertDialog for an error the screen cannot clear itself (a failed poll, a failed chain
 * read): shows while `message` is set, and once closed stays closed until the message changes.
 */
export function AlertWhen({
  message,
  ...rest
}: { message: string | null } & Omit<Parameters<typeof AlertDialog>[0], "message" | "onClose">) {
  const [closed, setClosed] = useState<string | null>(null);
  if (!message || message === closed) return null;
  return <AlertDialog {...rest} message={message} onClose={() => setClosed(message)} />;
}
