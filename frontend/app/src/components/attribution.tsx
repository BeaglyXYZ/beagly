import { ATTRIBUTION } from "@beagly/shared";

/**
 * The CoinGecko attribution: required on every screen that shows CoinGecko data (root rule 8).
 * The wording is ATTRIBUTION from @beagly/shared, never rewritten.
 */
export function Attribution({ className = "" }: { className?: string }) {
  return (
    <p
      className={`flex flex-wrap justify-center gap-x-4 gap-y-1 text-[0.7rem] text-white/55 ${className}`}
    >
      <a
        className="inline-flex items-center gap-1.5 hover:text-white/85"
        href={ATTRIBUTION.onchain.href}
        target="_blank"
        rel="noreferrer"
      >
        {/* biome-ignore lint/performance/noImgElement: tiny static brand symbol */}
        <img src="/geckoterminal-symbol.svg" alt="" width={12} height={12} />
        {ATTRIBUTION.onchain.text}
      </a>
      <a
        className="inline-flex items-center gap-1.5 hover:text-white/85"
        href={ATTRIBUTION.api.href}
        target="_blank"
        rel="noreferrer"
      >
        {/* biome-ignore lint/performance/noImgElement: tiny static brand symbol */}
        <img src="/coingecko-symbol.svg" alt="" width={12} height={12} />
        {ATTRIBUTION.api.text}
      </a>
    </p>
  );
}
