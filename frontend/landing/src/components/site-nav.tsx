"use client";

import { useEffect, useState } from "react";
import { OriginLink } from "./origin-link";
import styles from "./site-nav.module.css";

const LINKS = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#modes", label: "Modes" },
  { href: "#fair", label: "Why it's fair" },
];

/** Transparent over the hero, then a floating glass pill once the page scrolls. */
export function SiteNav({ appUrl }: { appUrl: string }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(scrollY > 40);
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={styles.nav} data-scrolled={scrolled}>
      <div className={styles.bar}>
        <a className={styles.logo} href="/">
          {/* biome-ignore lint/performance/noImgElement: small static SVG, no optimisation needed */}
          <img src="/logo.svg" alt="" width={40} height={44} />
          Beagly
        </a>
        <nav className={styles.links} aria-label="Sections">
          {LINKS.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>
        <OriginLink className={styles.cta} href={appUrl} newTab>
          Play now
        </OriginLink>
      </div>
    </header>
  );
}
