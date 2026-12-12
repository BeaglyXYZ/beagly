// Card-safe facts in words, for the Blink description and the card image. Every value is a
// T0+24h feature from the card; an unknown value reads "unknown", never 0 (rule 5).
import { CARD_WINDOW_MAX_CANDLES, type CardFeatures } from "../data/features.ts";
import { RULES } from "../data/rules.ts";

export interface Fact {
  label: string;
  value: string;
}

const UNKNOWN = "unknown";
const num = (x: number, d = 0) =>
  x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export function pct(x: number | null | undefined, signed = true): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return UNKNOWN;
  const s = `${num(Math.abs(x), Math.abs(x) >= 100 ? 0 : 1)}%`;
  if (!signed) return s;
  return x > 0 ? `+${s}` : x < 0 ? `−${s}` : s;
}

/** Share in [0, 1] as a percent. */
export const share = (x: number | null | undefined) =>
  x === null || x === undefined ? UNKNOWN : pct(x * 100, false);

export function usd(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return UNKNOWN;
  if (x >= 1e6) return `$${num(x / 1e6, 1)}M`;
  if (x >= 1e3) return `$${num(x / 1e3, 1)}K`;
  return `$${num(x, 0)}`;
}

const count = (x: number | null | undefined) =>
  x === null || x === undefined ? UNKNOWN : num(x, 0);

/**
 * Hours with trades out of the hourly candles the card window can hold. The window starts at the
 * hour T0 falls in, so it can hold 25 candles, not 24 (a card showed "25 of 24"). The stored
 * chart cannot give the denominator: GeckoTerminal skips hours without a swap, so its length is
 * the traded hours again. Unknown stays "unknown".
 */
export function activeHoursText(active: number | null | undefined): string {
  if (active === null || active === undefined || !Number.isFinite(active)) return UNKNOWN;
  return `${count(active)} of ${Math.max(CARD_WINDOW_MAX_CANDLES, active)}`;
}

/** The facts shown on the card, in display order. */
export function cardFacts(f: CardFeatures): Fact[] {
  const t = f.trades;
  const facts: Fact[] = [
    { label: "Price over day 1", value: pct(f.price.price_change_pct) },
    { label: "From day-1 high", value: pct(f.price.drawdown_from_high_pct) },
    { label: "Volume day 1", value: usd(f.volume.volume_usd) },
    { label: "Hours with trades", value: activeHoursText(f.volume.active_hours) },
    { label: "Volume in first 6h", value: share(f.volume.first6h_volume_share) },
    { label: "Volume in last 6h", value: share(f.volume.last6h_volume_share) },
    { label: "Trades that sold", value: share(t?.sell_share) },
    {
      label: "Wallets trading",
      value: t ? `${count(t.unique_wallets)}${t.complete ? "" : "+"}` : UNKNOWN,
    },
  ];
  return facts;
}

export const venueName = (v: string) =>
  (
    ({
      pumpswap: "PumpSwap",
      raydium: "Raydium",
      "raydium-launchlab": "Raydium LaunchLab",
      "meteora-damm-v2": "Meteora DAMM v2",
      "meteora-dbc": "Meteora DBC",
    }) as Record<string, string>
  )[v] ?? v;

/** The public RUG/RUN rule in one sentence, for the rule version of the set. */
export function ruleText(ruleVersion: string): string {
  const r = RULES.find((x) => x.version === ruleVersion);
  if (!r) return `Rule ${ruleVersion}.`;
  return (
    `RUG means that by day ${r.horizonDays} the price fell below ${num(r.priceFloor * 100)}% of the ` +
    `day-1 price, or daily volume was under $${num(r.minDailyVolumeUsd)} on each of the last ` +
    `${r.deadDays} days before day ${r.horizonDays}. RUN means it was still trading after ${r.horizonDays} days; it does not mean safe ` +
    `(rule ${r.version}).`
  );
}
