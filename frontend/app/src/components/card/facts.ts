import type { DisguisedCard } from "@beagly/shared";
import { count, growth, pct, share, UNKNOWN, usd } from "@/lib/format";

/** One number on the card front, with the card part (PublicSource.part) it came from. */
export interface Fact {
  key: string;
  label: string;
  value: string;
  /** Matches PublicSource.part: "price,volume,chart" | "trades" | "liquidity". */
  part: string;
  /** Plain-language meaning, for someone new to crypto. */
  help: string;
}

/** The card's facts, with the same wording as the landing's card (backend card-text). */
export function cardFacts(card: DisguisedCard): Fact[] {
  const f = card.features;
  const t = f.trades;
  const pv = "price,volume,chart";
  return [
    {
      key: "change",
      label: "Price over day 1",
      value: growth(f.price.price_change_pct),
      part: pv,
      help: "How much the price moved from launch to 24 hours later. A big rise shows as a multiple: ×20 is 20 times the launch price.",
    },
    {
      key: "drawdown",
      label: "From day-1 high",
      value: pct(f.price.drawdown_from_high_pct),
      part: pv,
      help: "How far the price ended below its highest point of the first day.",
    },
    {
      key: "volume",
      label: "Volume day 1",
      value: usd(f.volume.volume_usd),
      part: pv,
      help: "Dollar value of everything bought and sold in the first 24 hours.",
    },
    {
      key: "hours",
      label: "Hours with trades",
      // The window is the launch hour plus 24 (up to 25 hourly candles).
      value:
        f.volume.active_hours == null
          ? UNKNOWN
          : `${f.volume.active_hours} of ${Math.max(25, f.volume.active_hours)}`,
      part: pv,
      help: "In how many of the first hours someone traded at all.",
    },
    {
      key: "sells",
      label: "Trades that sold",
      value: share(t?.sell_share),
      part: "trades",
      help: "Share of the sampled trades that were sells.",
    },
    {
      key: "wallets",
      label: "Wallets trading",
      // A capped trade sample is a lower bound, shown with "+".
      value: t ? `${count(t.unique_wallets)}${t.complete ? "" : "+"}` : UNKNOWN,
      part: "trades",
      help: "Different wallets in the sampled trades. A + means the sample hit its cap.",
    },
    {
      key: "lp",
      label: "Liquidity pulled",
      value: f.liquidity ? usd(f.liquidity.lp_removed_usd) : UNKNOWN,
      part: "liquidity",
      help: "Dollars of liquidity taken out of the pool in the first day.",
    },
    {
      key: "last6h",
      label: "Volume in last 6h",
      value: share(f.volume.last6h_volume_share),
      part: pv,
      help: "Share of the day's trading that happened in its last 6 hours. Low means interest faded.",
    },
    {
      key: "quiet",
      label: "Since last trade",
      value:
        f.volume.hours_since_last_trade == null ? UNKNOWN : `${f.volume.hours_since_last_trade}h`,
      part: pv,
      help: "Hours between the last trade and the moment on the card (24 hours after launch).",
    },
    {
      key: "top5",
      label: "Top 5 wallets' volume",
      value: share(t?.top5_wallet_volume_share),
      part: "trades",
      help: "Share of the sampled trading done by the 5 busiest wallets. High means a few wallets drive it.",
    },
    {
      key: "median",
      label: "Typical trade",
      value: usd(t?.median_trade_usd),
      part: "trades",
      help: "The median trade size in the sample: half the trades were smaller, half bigger.",
    },
    {
      key: "lpRemoves",
      label: "Times liquidity pulled",
      value: f.liquidity ? count(f.liquidity.lp_removes) : UNKNOWN,
      part: "liquidity",
      help: "How many times liquidity was taken out of the pool in the first day.",
    },
    {
      key: "runup",
      label: "Highest run-up",
      value: growth(f.price.runup_max_pct),
      part: pv,
      help: "How far the price rose above its launch price at its highest point of the first day. A big rise shows as a multiple: ×20 is 20 times the launch price.",
    },
    {
      key: "topHour",
      label: "Busiest hour's volume",
      value: share(f.volume.top_hour_volume_share),
      part: pv,
      help: "Share of the day's trading that happened in its single busiest hour.",
    },
  ];
}

/** One page of the card's details. */
export interface FactPage {
  title: string;
  facts: Fact[];
}

/**
 * The card's facts in pages: first the two headline numbers (shown big), then three pages of four
 * by theme. Every page is from the same T0+24h features, so no page can leak the answer.
 */
export function cardPages(card: DisguisedCard): FactPage[] {
  const by = new Map(cardFacts(card).map((f) => [f.key, f]));
  const pick = (...keys: string[]) => keys.flatMap((k) => by.get(k) ?? []);
  return [
    { title: "Overview", facts: pick("change", "drawdown") },
    { title: "Volume", facts: pick("volume", "hours", "last6h", "quiet") },
    { title: "Traders", facts: pick("wallets", "sells", "top5", "median") },
    { title: "More", facts: pick("lp", "lpRemoves", "runup", "topHour") },
  ];
}
