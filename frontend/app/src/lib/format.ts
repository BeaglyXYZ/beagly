// Number formats for cards and reveals. Unknown (null) is shown as "—", never as 0 (CLAUDE.md).

export const UNKNOWN = "—";

export const usd = (x: number | null | undefined) =>
  x == null
    ? UNKNOWN
    : x >= 1e6
      ? `$${(x / 1e6).toFixed(1)}M`
      : x >= 1e3
        ? `$${(x / 1e3).toFixed(1)}K`
        : `$${x < 10 ? x.toFixed(2) : Math.round(x)}`;

/** A percent value (already in percent, e.g. -88.31). */
export const pct = (x: number | null | undefined, signed = true) =>
  x == null
    ? UNKNOWN
    : `${signed && x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(Math.abs(x) >= 100 ? 0 : 1)}%`;

/**
 * A price rise in percent; from +1000% up it reads as a multiple ("×10.7K"), since a number like
 * +1067316% is hard to read. Falls and smaller rises stay percents.
 */
export const growth = (x: number | null | undefined) => {
  if (x == null || x < 1000) return pct(x);
  const m = 1 + x / 100;
  return `×${m >= 1e6 ? `${(m / 1e6).toFixed(1)}M` : m >= 1e4 ? `${(m / 1e3).toFixed(1)}K` : Math.round(m).toLocaleString("en-US")}`;
};

/** A share 0..1 as a whole percent. */
export const share = (x: number | null | undefined) =>
  x == null ? UNKNOWN : `${Math.round(x * 100)}%`;

export const count = (x: number | null | undefined) =>
  x == null ? UNKNOWN : x.toLocaleString("en-US");

/** tUSDC base units (6 decimals, decimal string) as "1.50 tUSDC". */
export const tusdc = (base: string | null | undefined, sign = false) => {
  if (base == null) return UNKNOWN;
  const n = Number(base) / 1e6;
  return `${sign && n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)} tUSDC`;
};

export const shortAddr = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/**
 * The backend keeps no full token name, so `name` is usually the symbol again ("AODF $AODF").
 * The symbol is shown only when it says something the name does not (case and `$` ignored).
 */
export const showSymbol = (name: string, symbol: string) => {
  const bare = (s: string) => s.replace(/^\$/, "").trim().toLowerCase();
  return bare(symbol) !== "" && bare(name) !== bare(symbol);
};
