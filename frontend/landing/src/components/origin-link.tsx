"use client";

import { type PointerEvent, type ReactNode, useRef, useState } from "react";
import styles from "./origin-link.module.css";

/** Diameter of a circle centred at (x, y) that covers the whole w x h box. */
function coverDiameter(w: number, h: number, x: number, y: number) {
  return Math.ceil(
    2 *
      Math.max(
        Math.hypot(x, y),
        Math.hypot(w - x, y),
        Math.hypot(x, h - y),
        Math.hypot(w - x, h - y),
      ),
  );
}

/**
 * A link whose fill grows as a circle from where the pointer came in, and shrinks back toward where
 * it left. Keyboard focus fills from the centre.
 */
export function OriginLink({
  href,
  className,
  children,
  newTab = false,
}: {
  href: string;
  className?: string;
  children: ReactNode;
  /** Opens in a new tab, so the landing page stays open behind the app. */
  newTab?: boolean;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [filled, setFilled] = useState(false);

  const setOrigin = (x: number, y: number) => {
    const node = ref.current;
    if (!node) return;
    const { width, height } = node.getBoundingClientRect();
    node.style.setProperty("--x", `${x}px`);
    node.style.setProperty("--y", `${y}px`);
    node.style.setProperty("--d", `${coverDiameter(width, height, x, y)}px`);
  };
  const fromPointer = (e: PointerEvent<HTMLAnchorElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setOrigin(e.clientX - rect.left, e.clientY - rect.top);
  };
  const fromCentre = () => {
    const node = ref.current;
    if (!node) return;
    const { width, height } = node.getBoundingClientRect();
    setOrigin(width / 2, height / 2);
  };

  return (
    <a
      ref={ref}
      href={href}
      {...(newTab && { target: "_blank", rel: "noopener" })}
      className={`${styles.link} ${className ?? ""}`}
      data-filled={filled}
      onPointerEnter={(e) => {
        fromPointer(e);
        setFilled(true);
      }}
      onPointerLeave={(e) => {
        fromPointer(e);
        setFilled(false);
      }}
      onFocus={(e) => {
        if (!e.currentTarget.matches(":focus-visible")) return;
        fromCentre();
        setFilled(true);
      }}
      onBlur={() => setFilled(false)}
    >
      <span className={styles.fill} aria-hidden="true" />
      <span className={styles.label}>{children}</span>
    </a>
  );
}
