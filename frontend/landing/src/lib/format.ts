/**
 * The backend keeps no full token name, so `name` is usually the symbol again ("AODF $AODF").
 * The symbol is shown only when it says something the name does not (case and `$` ignored).
 */
export const showSymbol = (name: string, symbol: string) => {
  const bare = (s: string) => s.replace(/^\$/, "").trim().toLowerCase();
  return bare(symbol) !== "" && bare(name) !== bare(symbol);
};
