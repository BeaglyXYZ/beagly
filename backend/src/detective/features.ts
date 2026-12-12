// The Detective's features and their fixed buckets (version D1v1).
//
// Features: the six strongest single features of the 7-day signal check (R6v1 AUC, n = 1,013,
// docs/research/signal-check.md §4.2 and research/data/signal-check-output.md). All of them are
// read from the card's own T0+24h data, never from a current value.
//
// Buckets: cut points rounded from the R6v1 quintile boundaries of that study and frozen here.
// They are the same for every card; they are never tuned per card or per round. Changing a cut
// point means a new DETECTIVE_VERSION. Intervals are [lo, hi): lo inclusive, hi exclusive.
import type { CardFeatures } from "../data/features.ts";

export const DETECTIVE_VERSION = "D1v1";

export type FeatureKey =
  | "last6h_volume_share"
  | "active_hours"
  | "price_change_pct"
  | "first6h_volume_share"
  | "drawdown_from_high_pct"
  | "sell_share";

export type Vector = Record<FeatureKey, number | null>;

export interface Text {
  en: string;
  id: string;
}

export interface Bucket {
  lo: number;
  hi: number;
  /** Completes "Of N earlier cards where …". */
  phrase: Text;
}

export interface FeatureDef {
  key: FeatureKey;
  /** Single-feature AUC on R6v1 (n = 1,013), the order used to break ties between hints. */
  aucR6: number;
  definition: Text;
  /** Where the value comes from, for "tap a number". */
  data: string;
  window: "[T0, T0+24h)";
  buckets: Bucket[];
  format: (v: number) => Text;
}

const INF = Number.POSITIVE_INFINITY;
const fmt = (v: number, digits: number, lang: "en" | "id") => {
  const s = v.toFixed(digits);
  return lang === "id" ? s.replace(".", ",") : s;
};
/** Share (0–1) as a percentage with enough digits to tell 0.05% from 0% and 99.7% from 100%. */
const sharePct = (v: number, lang: "en" | "id") =>
  `${fmt(v * 100, v < 0.01 ? 2 : v < 0.1 || v > 0.99 ? 1 : 0, lang)}%`;
const signedPct = (v: number, lang: "en" | "id") =>
  `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v), Math.abs(v) < 10 ? 1 : 0, lang)}%`;

const OHLCV = "hourly OHLCV (USD), candles starting in [floor_hour(T0), T0+24h)";
const TRADES = "trades/range sample, 4 × 6h slices of up to 300 trades in [T0, T0+24h)";

export const FEATURE_DEFS: readonly FeatureDef[] = [
  {
    key: "last6h_volume_share",
    aucR6: 0.304,
    definition: {
      en: "Share of the first day's USD volume traded in its last 6 hours (T0+18h to T0+24h).",
      id: "Porsi volume USD hari pertama yang terjadi di 6 jam terakhirnya (T0+18j s/d T0+24j).",
    },
    data: OHLCV,
    window: "[T0, T0+24h)",
    buckets: [
      {
        lo: -INF,
        hi: 0.001,
        phrase: {
          en: "the last 6 hours of the first day had under 0.1% of the day's volume",
          id: "volume 6 jam terakhir hari pertamanya di bawah 0,1% volume hari itu",
        },
      },
      {
        lo: 0.001,
        hi: 0.01,
        phrase: {
          en: "the last 6 hours had 0.1% to 1% of the day's volume",
          id: "volume 6 jam terakhirnya 0,1% sampai 1% volume hari itu",
        },
      },
      {
        lo: 0.01,
        hi: 0.1,
        phrase: {
          en: "the last 6 hours had 1% to 10% of the day's volume",
          id: "volume 6 jam terakhirnya 1% sampai 10% volume hari itu",
        },
      },
      {
        lo: 0.1,
        hi: INF,
        phrase: {
          en: "the last 6 hours had 10% or more of the day's volume",
          id: "volume 6 jam terakhirnya 10% atau lebih dari volume hari itu",
        },
      },
    ],
    format: (v) => ({
      en: `${sharePct(v, "en")} of the day's volume in the last 6 hours`,
      id: `${sharePct(v, "id")} volume hari itu ada di 6 jam terakhir`,
    }),
  },
  {
    key: "active_hours",
    aucR6: 0.322,
    definition: {
      en: "Hourly candles with any trade in the card window (up to 25: the window starts at the hour T0 falls in).",
      id: "Jumlah candle per jam yang ada trade-nya di jendela kartu (maks 25: jendela mulai dari jam tempat T0 jatuh).",
    },
    data: OHLCV,
    window: "[T0, T0+24h)",
    buckets: [
      {
        lo: -INF,
        hi: 21,
        phrase: {
          en: "trades happened in 20 or fewer of the first day's hours",
          id: "trade hanya terjadi di 20 jam atau kurang pada hari pertama",
        },
      },
      {
        lo: 21,
        hi: 24,
        phrase: {
          en: "trades happened in 21 to 23 of the first day's hours",
          id: "trade terjadi di 21 sampai 23 jam pada hari pertama",
        },
      },
      {
        lo: 24,
        hi: INF,
        phrase: {
          en: "trades happened in every hour of the first day",
          id: "trade terjadi di setiap jam pada hari pertama",
        },
      },
    ],
    format: (v) => ({
      en: `trades in ${v} hourly candles of the first day`,
      id: `ada trade di ${v} candle per jam pada hari pertama`,
    }),
  },
  {
    key: "price_change_pct",
    aucR6: 0.342,
    definition: {
      en: "Card price (close of the last hourly candle before T0+24h) against the first candle's open.",
      id: "Harga kartu (close candle terakhir sebelum T0+24j) dibanding open candle pertama.",
    },
    data: OHLCV,
    window: "[T0, T0+24h)",
    buckets: [
      {
        lo: -INF,
        hi: -93,
        phrase: {
          en: "the price fell more than 93% in the first day",
          id: "harganya turun lebih dari 93% di hari pertama",
        },
      },
      {
        lo: -93,
        hi: -80,
        phrase: {
          en: "the price fell 80% to 93% in the first day",
          id: "harganya turun 80% sampai 93% di hari pertama",
        },
      },
      {
        lo: -80,
        hi: -10,
        phrase: {
          en: "the price fell 10% to 80% in the first day",
          id: "harganya turun 10% sampai 80% di hari pertama",
        },
      },
      {
        lo: -10,
        hi: 100,
        phrase: {
          en: "the price ended the first day between −10% and +100%",
          id: "harganya di akhir hari pertama antara −10% dan +100%",
        },
      },
      {
        lo: 100,
        hi: INF,
        phrase: {
          en: "the price more than doubled in the first day",
          id: "harganya naik lebih dari dua kali lipat di hari pertama",
        },
      },
    ],
    format: (v) => ({
      en: `price ${signedPct(v, "en")} over the first day`,
      id: `harga ${signedPct(v, "id")} selama hari pertama`,
    }),
  },
  {
    key: "first6h_volume_share",
    aucR6: 0.648,
    definition: {
      en: "Share of the first day's USD volume traded in its first 6 hours.",
      id: "Porsi volume USD hari pertama yang terjadi di 6 jam pertamanya.",
    },
    data: OHLCV,
    window: "[T0, T0+24h)",
    buckets: [
      {
        lo: -INF,
        hi: 0.6,
        phrase: {
          en: "the first 6 hours had under 60% of the day's volume",
          id: "volume 6 jam pertamanya di bawah 60% volume hari itu",
        },
      },
      {
        lo: 0.6,
        hi: 0.93,
        phrase: {
          en: "the first 6 hours had 60% to 93% of the day's volume",
          id: "volume 6 jam pertamanya 60% sampai 93% volume hari itu",
        },
      },
      {
        lo: 0.93,
        hi: 0.99,
        phrase: {
          en: "the first 6 hours had 93% to 99% of the day's volume",
          id: "volume 6 jam pertamanya 93% sampai 99% volume hari itu",
        },
      },
      {
        lo: 0.99,
        hi: INF,
        phrase: {
          en: "99% or more of the day's volume came in the first 6 hours",
          id: "99% atau lebih volume hari itu terjadi di 6 jam pertama",
        },
      },
    ],
    format: (v) => ({
      en: `${sharePct(v, "en")} of the day's volume in the first 6 hours`,
      id: `${sharePct(v, "id")} volume hari itu ada di 6 jam pertama`,
    }),
  },
  {
    key: "drawdown_from_high_pct",
    aucR6: 0.357,
    definition: {
      en: "Card price against the highest price of the first day.",
      id: "Harga kartu dibanding harga tertinggi hari pertama.",
    },
    data: OHLCV,
    window: "[T0, T0+24h)",
    buckets: [
      {
        lo: -INF,
        hi: -97,
        phrase: {
          en: "the price ended the day more than 97% below its high",
          id: "harganya di akhir hari lebih dari 97% di bawah puncaknya",
        },
      },
      {
        lo: -97,
        hi: -93,
        phrase: {
          en: "the price ended the day 93% to 97% below its high",
          id: "harganya di akhir hari 93% sampai 97% di bawah puncaknya",
        },
      },
      {
        lo: -93,
        hi: -80,
        phrase: {
          en: "the price ended the day 80% to 93% below its high",
          id: "harganya di akhir hari 80% sampai 93% di bawah puncaknya",
        },
      },
      {
        lo: -80,
        hi: -55,
        phrase: {
          en: "the price ended the day 55% to 80% below its high",
          id: "harganya di akhir hari 55% sampai 80% di bawah puncaknya",
        },
      },
      {
        lo: -55,
        hi: INF,
        phrase: {
          en: "the price ended the day less than 55% below its high",
          id: "harganya di akhir hari kurang dari 55% di bawah puncaknya",
        },
      },
    ],
    format: (v) => ({
      en: `${signedPct(v, "en")} from the first day's high`,
      id: `${signedPct(v, "id")} dari puncak hari pertama`,
    }),
  },
  {
    key: "sell_share",
    aucR6: 0.626,
    definition: {
      en: "Sells as a share of sampled trades in the first day (a sample, not every trade).",
      id: "Porsi transaksi jual dari sampel trade hari pertama (sampel, bukan semua trade).",
    },
    data: TRADES,
    window: "[T0, T0+24h)",
    buckets: [
      {
        lo: -INF,
        hi: 0.42,
        phrase: {
          en: "sells were under 42% of sampled trades",
          id: "transaksi jual di bawah 42% dari sampel trade",
        },
      },
      {
        lo: 0.42,
        hi: 0.51,
        phrase: {
          en: "sells were 42% to 51% of sampled trades",
          id: "transaksi jual 42% sampai 51% dari sampel trade",
        },
      },
      {
        lo: 0.51,
        hi: 0.59,
        phrase: {
          en: "sells were 51% to 59% of sampled trades",
          id: "transaksi jual 51% sampai 59% dari sampel trade",
        },
      },
      {
        lo: 0.59,
        hi: INF,
        phrase: {
          en: "sells were 59% or more of sampled trades",
          id: "transaksi jual 59% atau lebih dari sampel trade",
        },
      },
    ],
    format: (v) => ({
      en: `${sharePct(v, "en")} of sampled trades were sells`,
      id: `${sharePct(v, "id")} sampel trade adalah jual`,
    }),
  },
];

export const FEATURE_KEYS = FEATURE_DEFS.map((f) => f.key);

export function bucketIndex(def: FeatureDef, v: number): number {
  return def.buckets.findIndex((b) => v >= b.lo && v < b.hi);
}

/** The Detective's view of a card: only these six T0+24h values. Unknown stays null. */
export function detectiveVector(c: CardFeatures): Vector {
  return {
    last6h_volume_share: c.volume.last6h_volume_share,
    active_hours: c.volume.active_hours,
    price_change_pct: c.price.price_change_pct,
    first6h_volume_share: c.volume.first6h_volume_share,
    drawdown_from_high_pct: c.price.drawdown_from_high_pct,
    sell_share: c.trades?.sell_share ?? null,
  };
}
