import assert from "node:assert/strict";
import { test } from "node:test";
import type { Candle } from "../data/rules.ts";
import { assertNoIdentity, cardAlias, revealCharts } from "./reveal.ts";

const t0 = 1_760_000_400 + 1800;
const series: Candle[] = Array.from({ length: 31 * 24 }, (_, h) => [
  1_760_000_400 + h * 3600,
  2,
  4,
  1,
  2,
  10.123,
]);

test("revealCharts splits at T0+7d and stops at T0+30d, prices indexed to p0 = 100", () => {
  const { chartToAnswer, chartAfter } = revealCharts(series, t0, 2, 7);
  assert.equal(chartToAnswer[0]?.h, 0);
  assert.deepEqual(chartToAnswer[0], { h: 0, o: 100, hi: 200, lo: 50, c: 100, v: 10.12 });
  assert.equal(chartToAnswer.at(-1)?.h, 7 * 24);
  assert.equal(chartAfter[0]?.h, 7 * 24 + 1);
  assert.equal(chartAfter.at(-1)?.h, 30 * 24);
  assert.equal(chartToAnswer.length + chartAfter.length, 30 * 24 + 1);
});

test("revealCharts drops candles outside the window", () => {
  const early: Candle = [1_760_000_400 - 3600, 1, 1, 1, 1, 1];
  const { chartToAnswer } = revealCharts([early, ...series], t0, 2, 7);
  assert.equal(chartToAnswer[0]?.h, 0);
});

test("cardAlias is stable per set and leaf and differs across leaves", () => {
  assert.equal(cardAlias(1, 7), cardAlias(1, 7));
  assert.match(cardAlias(1, 7), /^Token #\d{4}$/);
  const all = new Set(Array.from({ length: 50 }, (_, i) => cardAlias(1, i)));
  assert.ok(all.size > 40);
});

const card = (venue: string, extra: Record<string, unknown> = {}) => ({
  setId: 3,
  leafIndex: 400,
  alias: "Token #0400",
  features: { v: 1, venue, graduated_in_window: null, liquidity: { lp_removes: 0 }, ...extra },
  sources: [
    {
      part: "price,volume,chart",
      endpoint: "/onchain/networks/solana/pools/{pool}/ohlcv/hour",
      window: "hourly candles from the launch hour to 24 hours after launch",
      provider: "GeckoTerminal (CoinGecko API)",
    },
    {
      part: "liquidity",
      endpoint: "/onchain/networks/solana/pools/{pool}/liquidity_events",
      window: "liquidity events in the first 24 hours",
      provider: "GeckoTerminal (CoinGecko API)",
    },
  ],
});
const ids = (symbol: string, poolName = `${symbol} / SOL`) => ({
  pool: "PoolAddr1111111111111111111111111111111111",
  mint: "MintAddr1111111111111111111111111111111111",
  t0: "1760000400",
  symbol,
  poolName,
});

test("assertNoIdentity: symbols that are part of keys, enum values or fixed texts pass", () => {
  for (const [symbol, venue] of [
    ["enu", "pumpswap"],
    ["ray", "raydium"],
    ["win", "pumpswap"],
    ["liq", "meteora-damm-v2"],
    ["Token", "pumpswap"],
    ["launch", "pumpswap"],
    ["GeckoTerminal", "pumpswap"],
    ["pumpswap", "pumpswap"],
    ["solana", "pumpswap"],
  ] as const)
    assert.doesNotThrow(() => assertNoIdentity(card(venue), ids(symbol)), symbol);
});

test("assertNoIdentity: addresses and T0 are caught anywhere in the JSON", () => {
  const i = ids("ABC");
  for (const leak of [i.pool, i.mint, i.t0, `x${i.pool}x`])
    assert.throws(() => assertNoIdentity(card("pumpswap", { note: leak }), i), /leak/, leak);
  assert.throws(() => assertNoIdentity(card("pumpswap", { [i.mint]: 1 }), i), /leak/);
  assert.throws(() => assertNoIdentity(card(`raydium ${i.t0}`), i), /leak/);
});

test("assertNoIdentity: symbol or pool name as a value or a whole word is caught", () => {
  for (const [symbol, value] of [
    ["ray", "ray"],
    ["ray", "RAY"],
    ["win", "the WIN token"],
    ["liq", "liq/SOL"],
    ["$WIF", "buy $wif now"],
    ["enu", ["x", { deep: "ENU" }]],
  ] as const)
    assert.throws(
      () => assertNoIdentity(card("pumpswap", { note: value }), ids(symbol)),
      /leak/,
      `${symbol} in ${JSON.stringify(value)}`,
    );
  assert.throws(
    () => assertNoIdentity(card("pumpswap", { note: "JPM / SOL" }), ids("JPMX", "JPM / SOL")),
    /leak/,
  );
});

test("assertNoIdentity: a name inside a longer word is not a leak, a short one as a value is", () => {
  assert.doesNotThrow(() => assertNoIdentity(card("pumpswap", { note: "rays" }), ids("ray")));
  assert.doesNotThrow(() => assertNoIdentity(card("pumpswap"), ids("a", "")));
  assert.throws(() => assertNoIdentity(card("pumpswap", { note: "AI" }), ids("ai")), /leak/);
});
