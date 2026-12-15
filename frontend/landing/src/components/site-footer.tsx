import { Attribution } from "./attribution";
import styles from "./site-footer.module.css";

// The footer, laid out like hellonear's: a wide scene behind it (Beagly resting on a rooftop over the
// city, case closed), the name large on the left, the links in columns on the right, and one line at
// the bottom (here the CoinGecko attribution and the hackathon).

const PRODUCT = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#modes", label: "Modes" },
  { href: "#fair", label: "Why it's fair" },
  { href: "#demo", label: "Demo" },
];

const BUILT_ON = [
  { href: "https://solana.com", label: "Solana" },
  { href: "https://www.coingecko.com/en/api", label: "CoinGecko API" },
  { href: "https://www.geckoterminal.com", label: "GeckoTerminal" },
];

export function SiteFooter({ appUrl }: { appUrl: string }) {
  return (
    <footer className={styles.footer}>
      <div className={styles.scene} aria-hidden="true" />
      <div className={styles.top}>
        <div className={styles.brand}>
          <a className={styles.name} href="/">
            {/* biome-ignore lint/performance/noImgElement: small static SVG, no optimisation needed */}
            <img src="/logo.svg" alt="" width={80} height={88} />
            Beagly
          </a>
          <p>Get rugged here, not in your wallet.</p>
        </div>

        <nav className={styles.columns} aria-label="Footer">
          <div>
            <h2>Product</h2>
            <ul>
              <li>
                <a href={appUrl} target="_blank" rel="noopener">
                  Play now
                </a>
              </li>
              {PRODUCT.map((l) => (
                <li key={l.href}>
                  <a href={l.href}>{l.label}</a>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2>Built on</h2>
            <ul>
              {BUILT_ON.map((l) => (
                <li key={l.href}>
                  <a href={l.href} target="_blank" rel="noopener">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>
      </div>

      <div className={styles.bottom}>
        <Attribution className={styles.attribution} />
        <p>© 2026 Beagly. Built for Long Tail, a CoinGecko API hackathon on Solana.</p>
      </div>
    </footer>
  );
}
