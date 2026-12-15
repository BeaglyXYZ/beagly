"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePageLayer } from "@/components/under-bar";
import { reducedMotion } from "@/lib/prefs";

/** Width of the peeking Beagly, px. The art is 4:3. */
const PEEK_W = 200;

/**
 * A sheet that slides up from the bottom of the screen over a dimmed backdrop (GSAP). It is
 * portalled to the app screen (`[data-app-screen]` in the phone frame, else the body), so it is
 * never trapped inside a moving card. Closes with the ✕, a tap on the backdrop, Escape, or a
 * drag down on the handle; it slides away before `onClose` runs. Instant for reduced motion.
 */
export function BottomSheet({
  title,
  icon,
  peek,
  peekRatio = 0.75,
  peekCut = 0.869,
  peekWidth = PEEK_W,
  peekFront = true,
  onClose,
  children,
}: {
  title: string;
  icon?: ReactNode;
  /**
   * A transparent image (WebP with an AVIF twin) of Beagly peeking over the top edge: the line
   * where his body is cut sits 86.9% down the image, on the edge, so only the paw hangs in front.
   */
  peek?: string;
  /** Height over width of the peek art (the default art is 4:3). */
  peekRatio?: number;
  /** Where the panel's top edge cuts the art, from its top (0 to 1). */
  peekCut?: number;
  /** Peek width, px. */
  peekWidth?: number;
  /** Draw what hangs below the cut (paws on the edge) in front of the panel. Off for art whose
   * lower part is a body, which must stay hidden behind the panel. */
  peekFront?: boolean;
  onClose: () => void;
  /** The content; a function gets `close`, to close with the slide-down first (e.g. "Next"). */
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [host, setHost] = useState<Element | null>(null);
  const layer = usePageLayer();
  const scope = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** What moves: the panel plus Beagly peeking over it, so they always travel together. */
  const sheet = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);

  useEffect(() => {
    setHost(document.querySelector("[data-app-screen]") ?? document.body);
  }, []);

  /** How far down the sheet must go to be fully off screen, Beagly's head included. */
  const hiddenY = () =>
    (sheet.current?.offsetHeight ?? 0) + (peek ? peekWidth * peekRatio * peekCut : 0) + 8;

  const still = () => reducedMotion();

  useGSAP(
    () => {
      if (!sheet.current || !backdrop.current) return;
      if (still()) return;
      gsap.from(backdrop.current, { autoAlpha: 0, duration: 0.3, ease: "power1.out" });
      // Fully below the screen, Beagly included, then up as one piece.
      gsap.from(sheet.current, { y: hiddenY, duration: 0.5, ease: "power3.out" });
    },
    { scope, dependencies: [host] },
  );

  const { contextSafe } = useGSAP({ scope });
  const close = contextSafe(() => {
    if (closing.current) return;
    closing.current = true;
    if (still() || !sheet.current || !backdrop.current) return onClose();
    gsap.to(backdrop.current, { autoAlpha: 0, duration: 0.25, ease: "power1.in" });
    gsap.to(sheet.current, {
      y: hiddenY,
      duration: 0.3,
      ease: "power2.in",
      onComplete: onClose,
    });
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  // Drag the handle down to close; a short drag springs back.
  const drag = useRef<{ y0: number; dy: number } | null>(null);
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { y0: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !sheet.current) return;
    d.dy = Math.max(0, e.clientY - d.y0);
    gsap.set(sheet.current, { y: d.dy });
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !sheet.current) return;
    if (d.dy > 90) close();
    else gsap.to(sheet.current, { y: 0, duration: 0.25, ease: "power2.out" });
  };

  // Pull the sheet down anywhere to close it, like a native sheet: from the header at once, from
  // the content once it is scrolled to the top (until then the content scrolls). Touch only; the
  // handle above covers mouse and pen.
  const body = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the panel exists once host is set
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    let pull: {
      y0: number;
      x0: number;
      lastY: number;
      lastT: number;
      v: number;
      on: boolean;
    } | null = null;
    const atTop = (t: EventTarget | null) =>
      !(t instanceof Node && body.current?.contains(t)) || (body.current?.scrollTop ?? 0) <= 0;
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1 || closing.current) return;
      const t = e.touches[0];
      pull = {
        y0: t.clientY,
        x0: t.clientX,
        lastY: t.clientY,
        lastT: e.timeStamp,
        v: 0,
        on: false,
      };
    };
    const move = (e: TouchEvent) => {
      const p = pull;
      const t = e.touches[0];
      if (!p || !t || !sheet.current) return;
      const step = t.clientY - p.lastY;
      p.v = step / Math.max(1, e.timeStamp - p.lastT);
      p.lastY = t.clientY;
      p.lastT = e.timeStamp;
      if (!p.on) {
        const dy = t.clientY - p.y0;
        const dx = Math.abs(t.clientX - p.x0);
        if (dx > Math.abs(dy)) {
          pull = null;
          return;
        }
        // Content scrolled down: let it scroll, and start pulling from where it reaches the top.
        if (step <= 0 || !atTop(e.target)) {
          p.y0 = t.clientY;
          return;
        }
        if (dy < 6) return;
        p.on = true;
        p.y0 = t.clientY;
      }
      e.preventDefault();
      gsap.set(sheet.current, { y: Math.max(0, t.clientY - p.y0) });
    };
    const end = () => {
      const p = pull;
      pull = null;
      if (!p?.on || !sheet.current) return;
      const dy = p.lastY - p.y0;
      if (dy > 90 || (dy > 24 && p.v > 0.5)) closeRef.current();
      else gsap.to(sheet.current, { y: 0, duration: 0.25, ease: "power2.out" });
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [host]);

  if (!host) return null;
  return createPortal(
    <>
      {/* React events bubble through portals: stop pointer events here so touching the sheet
          never drags the card that opened it. */}
      <div
        ref={scope}
        className={`${layer.className} z-50`}
        style={layer.style}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerMove={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        <button
          ref={backdrop}
          type="button"
          tabIndex={-1}
          aria-label="Close"
          onClick={close}
          className="absolute inset-0 cursor-default bg-black/55 backdrop-blur-[2px]"
        />
        <div ref={sheet} className="absolute inset-x-0 bottom-0 flex max-h-[80%] flex-col">
          {/* The panel's shadow, kept under Beagly: on the panel itself it would darken his paws. */}
          <div
            aria-hidden
            className="absolute inset-0 rounded-t-[28px] shadow-[0_-20px_48px_-12px_rgb(0_0_0/0.8)]"
          />
          {/* Beagly behind the panel: his body ends at its top edge. */}
          {peek && (
            <picture>
              <source type="image/avif" srcSet={peek.replace(/\.webp$/, ".avif")} />
              <img
                src={peek}
                alt=""
                aria-hidden
                width={1000}
                height={Math.round(1000 * peekRatio)}
                style={{ width: peekWidth, translate: `-50% -${peekCut * 100}%` }}
                className="pointer-events-none absolute top-0 left-1/2 z-0 h-auto"
              />
            </picture>
          )}
          <div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="relative z-[1] flex min-h-0 flex-1 flex-col rounded-t-[28px] border-t border-white/10 bg-surface pb-[env(safe-area-inset-bottom)]"
            style={layer.under ? { paddingBottom: layer.under } : undefined}
          >
            <div
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              className="flex cursor-grab touch-none justify-center pt-2.5 pb-1"
            >
              <span aria-hidden className="h-1.5 w-10 rounded-full bg-white/20" />
            </div>
            <div className="flex items-center justify-between gap-3 px-5 pt-1 pb-3">
              <div className="flex items-center gap-2.5">
                {icon}
                <p className="text-base font-semibold">{title}</p>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close"
                className="grid size-8 place-items-center rounded-full bg-white/8 text-white/70 hover:text-white"
              >
                ✕
              </button>
            </div>
            <div
              ref={body}
              className="scroll-accent min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-5 pt-1 pb-6"
            >
              {typeof children === "function" ? children(close) : children}
            </div>
          </div>
          {/* Only what hangs below his cut line (the paws on the edge) sits in front of the panel. */}
          {peek && peekFront && (
            <picture>
              <source type="image/avif" srcSet={peek.replace(/\.webp$/, ".avif")} />
              <img
                src={peek}
                alt=""
                aria-hidden
                width={1000}
                height={Math.round(1000 * peekRatio)}
                style={{
                  width: peekWidth,
                  translate: `-50% -${peekCut * 100}%`,
                  clipPath: `inset(${peekCut * 100}% 0 0 0)`,
                }}
                className="pointer-events-none absolute top-0 left-1/2 z-[2] h-auto"
              />
            </picture>
          )}
        </div>
      </div>
    </>,
    layer.under ? document.body : host,
  );
}
