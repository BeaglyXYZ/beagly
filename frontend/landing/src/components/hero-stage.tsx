"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import type { BeaglyScene } from "@/lib/beagly-scene";
import { reportModelDone, reportModelProgress } from "@/lib/model-load";
import styles from "./hero.module.css";

// Cursor parallax depth per layer, in px at the screen edge (far layers move little, near ones more).
const PARALLAX = { beagly: 28, copy: 5 };
const PARALLAX_MIN_WIDTH = 1024;
// Phones get a still render of Beagly instead of the 3D scene (no three.js, no 1.4 MB model).
const PHONE = "(max-width: 759px)";
// Size of /hero/beagly.glb in bytes, for the loading screen's progress when the server sends no
// Content-Length (a compressed response). Keep it in step with the file.
const MODEL_BYTES = 1_398_552;
// 1x1 transparent GIF: what the <picture> fetches instead of the still on larger screens.
const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/**
 * The hero's layered stage: the live 3D Beagly and the copy on top. The evidence-room
 * photo behind it is the shared RoomBackdrop (it carries on behind How it works).
 * The 3D scene (three.js + the model) loads only after the page is idle, so it never delays the first paint.
 */
export function HeroStage({ children }: { children: ReactNode }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const beaglyRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const [beaglyReady, setBeaglyReady] = useState(false);

  // Load and mount the 3D Beagly once the browser is idle; pause it while the hero is off screen.
  useEffect(() => {
    const holder = beaglyRef.current;
    const stage = stageRef.current;
    if (!holder || !stage) return;
    let scene: BeaglyScene | null = null;
    let cancelled = false;
    let observer: IntersectionObserver | null = null;

    const start = async () => {
      // The loading screen waits for this; if three.js or WebGL fails, it goes on without it.
      try {
        const { createBeaglyScene } = await import("@/lib/beagly-scene");
        if (cancelled) return;
        scene = createBeaglyScene({
          modelUrl: "/hero/beagly.glb",
          onReady: () => {
            setBeaglyReady(true);
            reportModelDone();
          },
          // Short of full until it is on screen: compressed bytes undercount the file.
          onProgress: (loaded, total) =>
            reportModelProgress(Math.min(0.95, loaded / (total || MODEL_BYTES))),
          onError: reportModelDone,
        });
      } catch {
        reportModelDone();
        return;
      }
      holder.appendChild(scene.canvas);
      observer = new IntersectionObserver(([entry]) => scene?.setRunning(entry.isIntersecting));
      observer.observe(stage);
    };
    const idle = window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 300));
    const cancelIdle = window.cancelIdleCallback ?? clearTimeout;
    let idleId = 0;
    const schedule = () => {
      idleId = idle(() => void start(), { timeout: 2000 }) as number;
    };
    // On a phone, wait: the 3D scene starts only if the window grows past the phone width.
    const phone = matchMedia(PHONE);
    const onPhoneChange = () => {
      if (phone.matches) return;
      phone.removeEventListener("change", onPhoneChange);
      schedule();
    };
    if (phone.matches) phone.addEventListener("change", onPhoneChange);
    else if (document.readyState === "complete") schedule();
    else addEventListener("load", schedule, { once: true });

    return () => {
      cancelled = true;
      phone.removeEventListener("change", onPhoneChange);
      removeEventListener("load", schedule);
      cancelIdle(idleId);
      observer?.disconnect();
      scene?.canvas.remove();
      scene?.dispose();
    };
  }, []);

  // Smoothed cursor parallax on large screens; off for reduced motion.
  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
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
      const shift = (k: number) => `translate3d(${-current.x * k}px, ${-current.y * k * 0.5}px, 0)`;
      if (beaglyRef.current) beaglyRef.current.style.transform = shift(PARALLAX.beagly);
      if (copyRef.current) copyRef.current.style.transform = shift(PARALLAX.copy);
      frame = requestAnimationFrame(tick);
    };
    addEventListener("pointermove", onMove, { passive: true });
    frame = requestAnimationFrame(tick);
    return () => {
      removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={stageRef} className={styles.stage}>
      <div
        ref={beaglyRef}
        className={styles.beagly}
        data-ready={beaglyReady}
        role="img"
        aria-label="Beagly, a beagle detective in a flat cap"
      >
        <picture className={styles.still}>
          <source media="(min-width: 760px)" srcSet={BLANK} />
          <source type="image/avif" srcSet="/modes/quick.avif" />
          {/* Art-directed phone-only still (the Quick pose, Beagly pointing): the <source> keeps larger
              screens from downloading it. */}
          <img src="/modes/quick.webp" alt="" width={928} height={1152} decoding="async" />
        </picture>
      </div>
      <div ref={copyRef} className={styles.copy}>
        {children}
      </div>
    </div>
  );
}
