"use client";

import { useEffect, useRef } from "react";
import styles from "./room-backdrop.module.css";

// The room photo (source 5440 x 3060), in source pixels. boardW is the board's width; boardX and
// boardY are where the camera aims: the top middle of the board (the EVIDENCE sign). The board's
// box is also in the CSS (.board, as percentages of the photo); keep the two in step.
const ROOM = {
  w: 5440,
  h: 3060,
  posY: 0.25,
  posXPhone: 0.5,
  boardX: 2725,
  boardY: 1040,
  boardW: 2315,
};
// Cursor parallax at the screen edge, in px, on large screens.
const PARALLAX = 8;
const PARALLAX_MIN_WIDTH = 1024;

/**
 * One background for the hero and How it works: the evidence-room photo stays pinned while the
 * page scrolls. While the hero is pinned the camera moves into the evidence board (--zp from 0
 * to 1, also set on the hero so its layers zoom with it); the board then stays,
 * dimmed, behind How it works.
 */
export function RoomBackdrop() {
  const rootRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const room = roomRef.current;
    if (!root || !room) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    const place = () => {
      // Mirror the photo's `cover` + `0% 25%` placement to find the board on screen. Measured from
      // the room's layout box, not getBoundingClientRect: that one includes the zoom, so measuring
      // while zoomed in (a resize, or a reload part-way down the page) aimed the camera wrong and
      // left a bare strip at the right edge.
      const b = root.getBoundingClientRect();
      const r = {
        left: b.left + room.offsetLeft,
        top: b.top + room.offsetTop,
        width: room.offsetWidth,
        height: room.offsetHeight,
      };
      const k = Math.max(r.width / ROOM.w, r.height / ROOM.h);
      const offY = (r.height - ROOM.h * k) * ROOM.posY;
      // On phones the photo is centred on the board (see the CSS).
      const offX = innerWidth <= 760 ? (r.width - ROOM.w * k) * ROOM.posXPhone : 0;
      room.style.transformOrigin = `${offX + ROOM.boardX * k}px ${offY + ROOM.boardY * k}px`;
      // The same point on screen, for the hero's layers to zoom around (the camera's target).
      const heroStyle = (root.nextElementSibling as HTMLElement | null)?.style;
      heroStyle?.setProperty("--board-x", `${r.left + offX + ROOM.boardX * k}px`);
      heroStyle?.setProperty("--board-y", `${r.top + offY + ROOM.boardY * k}px`);
      // Final scale: the board a little wider than the screen.
      root.style.setProperty(
        "--zs",
        String(Math.max((innerWidth * 1.15) / (ROOM.boardW * k) - 1, 0.6)),
      );
    };
    const update = () => {
      raf = 0;
      // Progress over the pinned part of the hero (its extra height beyond one screen).
      const hero = root.nextElementSibling as HTMLElement | null;
      const span = Math.max((hero?.offsetHeight ?? 0) - innerHeight, innerHeight * 0.5);
      const p = Math.min(Math.max(scrollY / span, 0), 1);
      // Also on the hero, so its layers follow the same progress (not on the root element: that
      // would restyle the whole page on every frame).
      const zp = p.toFixed(4);
      root.style.setProperty("--zp", zp);
      hero?.style.setProperty("--zp", zp);
      // After the zoom, the board drifts slowly while How it works scrolls over it (depth).
      const scene = root.parentElement;
      const rest = Math.max((scene?.offsetHeight ?? 0) - span - innerHeight, 1);
      root.style.setProperty("--zq", Math.min(Math.max((scrollY - span) / rest, 0), 1).toFixed(4));
      root.dataset.still = String(reduce.matches);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const onResize = () => {
      place();
      update();
    };
    onResize();

    // The sharp board layer loads once the page has loaded; the camera only reaches it on scroll.
    const loadBoard = () => {
      root.dataset.hd = "true";
    };
    if (document.readyState === "complete") loadBoard();
    else addEventListener("load", loadBoard, { once: true });
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onResize);

    // Smoothed cursor parallax (off for reduced motion and small screens).
    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => {
      target.x = (e.clientX / innerWidth) * 2 - 1;
      target.y = (e.clientY / innerHeight) * 2 - 1;
    };
    let frame = 0;
    const tick = () => {
      const on = innerWidth >= PARALLAX_MIN_WIDTH && !reduce.matches;
      current.x += ((on ? target.x : 0) - current.x) * 0.06;
      current.y += ((on ? target.y : 0) - current.y) * 0.06;
      room.style.translate = `${-current.x * PARALLAX}px ${-current.y * PARALLAX * 0.5}px`;
      frame = requestAnimationFrame(tick);
    };
    addEventListener("pointermove", onMove, { passive: true });
    frame = requestAnimationFrame(tick);

    return () => {
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onResize);
      removeEventListener("pointermove", onMove);
      removeEventListener("load", loadBoard);
      cancelAnimationFrame(raf);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={rootRef} className={styles.backdrop} aria-hidden="true">
      <div ref={roomRef} className={styles.room}>
        <div className={styles.photo}>
          <div className={styles.board} />
        </div>
      </div>
      <div className={styles.vignette} />
      <div className={styles.shade} />
    </div>
  );
}
