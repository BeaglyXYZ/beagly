import { ATTRIBUTION } from "@beagly/shared";
import styles from "./attribution.module.css";

/**
 * The CoinGecko attribution, as two links with the official GeckoTerminal and CoinGecko symbols
 * (brand kit, unaltered). The wording is ATTRIBUTION from @beagly/shared, never rewritten.
 */
export function Attribution({ className }: { className?: string }) {
  return (
    <p className={className ? `${styles.attribution} ${className}` : styles.attribution}>
      <a href={ATTRIBUTION.onchain.href} target="_blank" rel="noreferrer">
        {/* biome-ignore lint/performance/noImgElement: tiny static brand symbol */}
        <img src="/brands/geckoterminal-symbol.svg" alt="" width={14} height={14} />
        {ATTRIBUTION.onchain.text}
      </a>
      <a href={ATTRIBUTION.api.href} target="_blank" rel="noreferrer">
        {/* biome-ignore lint/performance/noImgElement: tiny static brand symbol */}
        <img src="/brands/coingecko-symbol.svg" alt="" width={14} height={14} />
        {ATTRIBUTION.api.text}
      </a>
    </p>
  );
}
