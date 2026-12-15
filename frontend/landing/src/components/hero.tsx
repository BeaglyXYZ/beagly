import Image from "next/image";
import styles from "./hero.module.css";
import { HeroStage } from "./hero-stage";

export function Hero({ appUrl }: { appUrl: string }) {
  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <HeroStage>
        <h1 id="hero-title">
          Get rugged here,
          <br />
          <span className={styles.accent}>not in your wallet.</span>
        </h1>
        <p>
          Beagly is a RUG/RUN prediction market on real Solana tokens. Learn to spot rugs for free
          in Practice.
        </p>
        <div className={styles.buttons}>
          <a className={styles.primary} href={appUrl} target="_blank" rel="noopener">
            <span>Play Beagly</span>
            <i>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M7 17 17 7M7 7h10v10" />
              </svg>
            </i>
          </a>
          {/* The demo video goes in the #demo section (next PR); until then this scrolls to it. */}
          <a className={styles.secondary} href="#demo">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
              <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
            </svg>
            Watch the demo
          </a>
        </div>
        <div className={styles.builtWith}>
          <span>Built with</span>
          {/* Official Solana logo (brand kit, dark-background version), unaltered. */}
          <a href="https://solana.com" target="_blank" rel="noopener">
            <Image src="/brands/solana.svg" alt="Solana" width={646} height={96} />
          </a>
          {/* Official CoinGecko API lockup (brand kit, dark-background version), unaltered. */}
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">
            <Image src="/brands/coingecko-api.svg" alt="CoinGecko API" width={1000} height={182} />
          </a>
        </div>
      </HeroStage>
    </section>
  );
}
