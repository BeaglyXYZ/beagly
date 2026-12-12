import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../test/fixtures.ts";
import {
  assertNoLeak,
  buildCard,
  canonicalJson,
  cardWindow,
  ohlcvFeatures,
  parseTrades,
  qualifies,
  sha256Hex,
  tradeFeatures,
} from "./features.ts";
import type { Candle } from "./rules.ts";

// CRAIC (pump-fun bonding curve, recorded 11 Dec 2026), T0 = pool_created_at.
const T0 = Date.parse("2026-10-14T04:36:59Z") / 1000;
const SERIES = (fixture("ohlcv_hour_craic_T30d.json").data.attributes.ohlcv_list as Candle[])
  .slice()
  .sort((a, b) => a[0] - b[0]);
const POOL = "DummyPoolAddressForLeakTest1111111111111111";
const BASE = "GXNXwLeoeupXEvufsXDQoEfk1immBtaE4kVFC4tBpump";

test("card window starts at the hour of T0 and stops before T0+24h", () => {
  const w = cardWindow(SERIES, T0);
  assert.equal(w.length, 21);
  assert.equal(w[0]?.[0], 1791950400); // 04:00, the candle that contains T0 (04:36:59)
  assert.ok(w.every((c) => c[0] < T0 + 86400));
});

test("OHLCV features of the CRAIC card (hand-checked)", () => {
  const f = ohlcvFeatures(SERIES, T0);
  assert.equal(f.p0, 0.000010218323461370369);
  assert.equal(f.volume_usd, 18171.31);
  assert.equal(f.active_hours, 21);
  assert.equal(f.price_change_pct, 231.61); // p0 / first open − 1
  assert.equal(f.hours_since_last_trade, 1.62); // last candle 02:00–03:00, card at 04:36:59
  assert.equal(f.last6h_volume_share, 0.0016); // (4.06 + 25.14) / 18171.31
  assert.ok(f.drawdown_from_high_pct !== null && f.drawdown_from_high_pct < 0);
  assert.ok(f.top_hour_volume_share !== null && Math.abs(f.top_hour_volume_share - 0.2614) < 1e-4);
});

test("no candle before T0+24h gives unknown features, not zeros", () => {
  const f = ohlcvFeatures([[T0 + 2 * 86400, 1, 1, 1, 1, 5]], T0);
  assert.equal(f.p0, null);
  assert.equal(f.price_change_pct, null);
  assert.equal(
    buildCard({
      venue: "pumpswap",
      series: [],
      t0: T0,
      graduatedInWindow: null,
      trades: null,
      liquidity: null,
    }),
    null,
  );
});

test("trade features from recorded trades/range pages", () => {
  const trades = [
    ...parseTrades(fixture("trades_range_craic_p1.json")),
    ...parseTrades(fixture("trades_range_craic_p2.json")),
  ];
  assert.equal(trades.length, 10);
  const f = tradeFeatures(trades, T0, true);
  assert.equal(f.trades, 10);
  assert.equal(f.buys, 5);
  assert.equal(f.sells, 5);
  assert.equal(f.sell_share, 0.5);
  assert.equal(f.unique_wallets, 9); // one wallet sold twice
  assert.equal(f.unique_buyers, 5);
  assert.equal(f.unique_sellers, 4);
  assert.equal(f.complete, true);
  // A trade outside [T0, T0+24h) is ignored.
  const late = tradeFeatures(
    [...trades, { ts: T0 + 86400, kind: "sell", wallet: "x", volumeUsd: 1e6 }],
    T0,
    false,
  );
  assert.equal(late.trades, 10);
  assert.equal(late.complete, false);
  const none = tradeFeatures([], T0, true);
  assert.equal(none.sell_share, null);
  assert.equal(none.median_trade_usd, null);
});

const card = () => {
  const trades = tradeFeatures(
    [
      ...parseTrades(fixture("trades_range_craic_p1.json")),
      ...parseTrades(fixture("trades_range_craic_p2.json")),
    ],
    T0,
    true,
  );
  const b = buildCard({
    venue: "pumpswap",
    series: SERIES,
    t0: T0,
    graduatedInWindow: false,
    trades,
    liquidity: { lp_removes: 0, lp_removed_usd: 0 },
  });
  assert.ok(b);
  return b;
};

const leakCtx = (p0: number) => ({
  strings: [
    POOL,
    BASE,
    "So11111111111111111111111111111111111111112",
    "Craic Coin",
    "CRAIC",
    "CRAIC / SOL",
  ],
  numbers: [T0, p0, 2275.89, 39071.49961, 0.00003907149961],
});

test("a built card passes the leak guard and qualifies", () => {
  const { card: c, p0 } = card();
  assertNoLeak(c, leakCtx(p0));
  assert.equal(qualifies(c), true);
  assert.equal(c.chart.at(-1)?.c, 100, "chart is indexed to the card price");
  assert.equal(c.chart[0]?.h, 0);
});

test("leak guard rejects names, tickers, addresses, dates and current values", () => {
  const { card: c, p0 } = card();
  const ctx = leakCtx(p0);
  const bad: [string, unknown][] = [
    ["name", { ...c, name: "Craic Coin" }],
    ["ticker", { ...c, ticker: "CRAIC" }],
    ["address value", { ...c, venue: BASE }],
    ["pool key", { ...c, extra: { pool: "x" } }],
    ["date", { ...c, launched: "2026-10-14" }],
    ["timestamp", { ...c, volume: { ...c.volume, at: T0 } }],
    ["unix number", { ...c, chart: [{ ...c.chart[0], h: T0 }] }],
    ["current reserve", { ...c, volume: { ...c.volume, volume_usd: 2275.89 } }],
    ["current fdv key", { ...c, fdv_usd: 1 }],
    ["holders", { ...c, holders: 120 }],
    ["camelCase key", { ...c, poolAddress: "x" }],
    ["absolute price key", { ...c, price_usd: 0.5 }],
    ["absolute card price", { ...c, price: { ...c.price, runup_max_pct: p0 } }],
    ["symbol string", { ...c, venue: "craic" }],
  ];
  for (const [what, x] of bad) assert.throws(() => assertNoLeak(x, ctx), /leak/, what);
});

test("canonical JSON is key-order independent and hashes stably", () => {
  const a = canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } });
  assert.equal(a, '{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}');
  assert.equal(canonicalJson({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }), a);
  assert.equal(
    sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});
