"use client";

import type { Side } from "@beagly/shared";
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import { haptic } from "@/lib/prefs";

export interface SwipeCardHandle {
  /** Throw the card to one side, as if swiped (buttons and arrow keys use this). */
  fling: (side: Side) => void;
}

interface Drag {
  id: number;
  x0: number;
  y0: number;
  dx: number;
  axis: "x" | "y" | null;
  lastX: number;
  lastT: number;
  vx: number;
}

/** Pixels the finger moves before the drag picks a direction (horizontal swipe or vertical scroll). */
const SLOP = 8;
const FLY_MS = 320;
const BACK_MS = 280;

/**
 * Wraps a card front so it can be swiped: left = RUG, right = RUN. The card follows the finger
 * with a slight rotation and the RUG or RUN stamp fades in with the drag. Past the threshold (or
 * a quick flick) it flies off and `onSwipe` runs; below it, it springs back. The first movement
 * decides the axis: a vertical start is left to the feed's scroll (touch-action: pan-y).
 * `onSwipe` resolves false when the call failed; the card then comes back.
 */
export function SwipeCard({
  children,
  onSwipe,
  disabled = false,
  reducedMotion,
  ref,
}: {
  children: ReactNode;
  onSwipe: (side: Side) => Promise<boolean>;
  disabled?: boolean;
  reducedMotion: boolean;
  ref?: Ref<SwipeCardHandle>;
}) {
  const el = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const flying = useRef(false);

  /**
   * Sets how far the card leans to a side (0 to 1) on the card and on the nearest
   * `[data-swipe-scope]` ancestor, so things outside the card (the RUG and RUN buttons) can react.
   */
  const stamp = (name: "--stamp-rug" | "--stamp-run", value: number) => {
    const node = el.current;
    if (!node) return;
    node.style.setProperty(name, String(value));
    node.closest<HTMLElement>("[data-swipe-scope]")?.style.setProperty(name, String(value));
  };

  const paint = (dx: number) => {
    const node = el.current;
    if (!node) return;
    const t = Math.max(80, Math.min(140, node.offsetWidth * 0.3));
    node.style.transform = `translate3d(${dx}px,0,0) rotate(${reducedMotion ? 0 : dx / 18}deg)`;
    stamp("--stamp-rug", Math.min(1, Math.max(0, -dx / t)));
    stamp("--stamp-run", Math.min(1, Math.max(0, dx / t)));
  };

  const back = () => {
    const node = el.current;
    if (!node) return;
    node.style.transition = reducedMotion
      ? "none"
      : `transform ${BACK_MS}ms cubic-bezier(.3,1.5,.5,1), opacity ${BACK_MS}ms ease`;
    node.style.opacity = "";
    paint(0);
  };

  const fling = async (side: Side) => {
    const node = el.current;
    if (!node || flying.current || disabled) return;
    flying.current = true;
    const dir = side === "RUN" ? 1 : -1;
    stamp(side === "RUN" ? "--stamp-run" : "--stamp-rug", 1);
    if (reducedMotion) {
      node.style.transition = "none";
      node.style.opacity = "0";
    } else {
      const w = Math.max(window.innerWidth, node.offsetWidth) * 1.1;
      node.style.transition = `transform ${FLY_MS}ms cubic-bezier(.2,.7,.3,1), opacity ${FLY_MS}ms ease-in`;
      node.style.transform = `translate3d(${dir * w}px,-24px,0) rotate(${dir * 24}deg)`;
      node.style.opacity = "0";
      await new Promise((r) => setTimeout(r, FLY_MS));
    }
    haptic("call");
    const ok = await onSwipe(side);
    flying.current = false;
    if (!ok) back();
  };

  useImperativeHandle(ref, () => ({ fling: (side) => void fling(side) }));

  // A fresh card starts level: clear any lean left on the scope by the card it replaces (the
  // stamps and the RUG/RUN button glow read these).
  useEffect(() => {
    const scope = el.current?.closest<HTMLElement>("[data-swipe-scope]");
    scope?.style.setProperty("--stamp-rug", "0");
    scope?.style.setProperty("--stamp-run", "0");
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || flying.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    drag.current = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      dx: 0,
      axis: null,
      lastX: e.clientX,
      lastT: e.timeStamp,
      vx: 0,
    };
    dragged.current = false;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (d.axis === null) {
      if (Math.hypot(dx, dy) < SLOP) return;
      d.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (d.axis === "y") {
        drag.current = null;
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      dragged.current = true;
      if (el.current) el.current.style.transition = "none";
    }
    const dt = e.timeStamp - d.lastT;
    if (dt > 0) d.vx = (e.clientX - d.lastX) / dt;
    d.lastX = e.clientX;
    d.lastT = e.timeStamp;
    d.dx = dx;
    paint(dx);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || e.pointerId !== d.id || d.axis !== "x") return;
    const w = el.current?.offsetWidth ?? 320;
    const threshold = Math.max(80, Math.min(140, w * 0.3));
    const flick = Math.abs(d.vx) > 0.6 && Math.abs(d.dx) > 40;
    if (Math.abs(d.dx) > threshold || flick) void fling(d.dx > 0 ? "RUN" : "RUG");
    else back();
  };

  const onPointerCancel = () => {
    if (drag.current?.axis === "x") back();
    drag.current = null;
  };

  return (
    <div
      ref={el}
      data-swipe-card
      className="relative touch-pan-y select-none will-change-transform"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClickCapture={(e) => {
        // A drag that ends on a number must not open that number's source.
        if (dragged.current) {
          e.preventDefault();
          e.stopPropagation();
          dragged.current = false;
        }
      }}
    >
      {children}
      <span
        aria-hidden
        className="pointer-events-none absolute top-6 right-5 -rotate-12 rounded-lg border-4 border-rug px-3 py-1 text-3xl font-black tracking-wider text-rug"
        style={{ opacity: "var(--stamp-rug, 0)" }}
      >
        RUG
      </span>
      <span
        aria-hidden
        className="pointer-events-none absolute top-6 left-5 rotate-12 rounded-lg border-4 border-run px-3 py-1 text-3xl font-black tracking-wider text-run"
        style={{ opacity: "var(--stamp-run, 0)" }}
      >
        RUN
      </span>
    </div>
  );
}
