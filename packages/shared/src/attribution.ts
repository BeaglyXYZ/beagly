// CoinGecko attribution, shown on every screen that displays its data.
// Source: docs/research/hackathon-rules-attribution.md. Before the reveal, links must never point
// to the specific token or pool page, because that gives the answer away.
export const ATTRIBUTION = {
  onchain: {
    text: "On-chain data provided by GeckoTerminal",
    href: "https://www.geckoterminal.com",
  },
  api: { text: "Powered by CoinGecko API", href: "https://www.coingecko.com/en/api/" },
} as const;
