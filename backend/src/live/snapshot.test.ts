import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../test/fixtures.ts";
import { assertNoLeak, buildCard, parseTrades, tradeFeatures } from "../data/features.ts";
import type { Candle } from "../data/rules.ts";
import { LIVE } from "./schedule.ts";
import {
  buildAt24h,
  buildLiveCard,
  ignoreReason,
  mayQualify,
  poolInfoFields,
  type Read,
  type TokenInfoBody,
  type TopHoldersBody,
  tokenInfoFields,
  topHoldersSummary,
} from "./snapshot.ts";

// Recorded responses: token info and top holders of WOKE and RS (11 Dec 2026), CRAIC hourly OHLCV
// and trades. Mixing tokens is fine here: these tests check parsing, timing and the leak guard.
const D = 86400;
const T0 = Date.parse("2026-10-14T04:36:59Z") / 1000; // CRAIC
const DUE = T0 + D;
const SERIES = (fixture("ohlcv_hour_craic_T30d.json").data.attributes.ohlcv_list as Candle[])
  .slice()
  .sort((a, b) => a[0] - b[0]);
const POOL = "9xDJ3Tw1Vt3s81LbhVj6khHJKepJZ4mef5mBZgYLZTj5";
const TOKEN = "AVxETM6mCa5S5NFpNZrjJRLDUwtoATDvG2EQB6Q9pump";
const iso = (ts: number) => new Date(ts * 1000).toISOString();

/** WOKE token info as if read at `fetchedAt`, with holders last updated at `holdersAt`. */
function infoRead(fetchedAt: number, holdersAt: number | null): Read<TokenInfoBody> {
  const body = structuredClone(fixture("token_info_woke.json"));
  body.data.attributes.holders.last_updated = holdersAt === null ? null : iso(holdersAt);
  return { body, endpoint: `/onchain/networks/solana/tokens/${TOKEN}/info`, fetchedAt };
}
function holdersRead(fetchedAt: number, updatedAt: number): Read<TopHoldersBody> {
  const body = structuredClone(fixture("top_holders_woke.json"));
  body.data.attributes.last_updated_at = iso(updatedAt);
  return {
    body,
    endpoint: `/onchain/networks/solana/tokens/${TOKEN}/top_holders?holders=40`,
    fetchedAt,
  };
}
const trades = tradeFeatures(
  [
    ...parseTrades(fixture("trades_range_craic_p1.json")),
    ...parseTrades(fixture("trades_range_craic_p2.json")),
  ],
  T0,
  false,
);

test("token info and top holders parse to the fields we keep (no holder addresses)", () => {
  const f = tokenInfoFields(fixture("token_info_woke.json"));
  assert.deepEqual(f, {
    gt_score: 50.38961038961038,
    holders_count: 173,
    top10_pct: 95.1366,
    holders_last_updated: "2026-12-11T16:55:10Z",
    mint_authority: "no",
    freeze_authority: "no",
    is_honeypot: "unknown",
    developer_holding_percentage: 0,
  });
  const th = topHoldersSummary(fixture("top_holders_woke.json"));
  assert.equal(th?.n, 15);
  assert.equal(th?.n_lp, 1); // rank 1 is the PumpSwap pool, labelled LP (87.05%)
  assert.ok(th && th.top10_pct !== null && th.top10_pct > 87);
  assert.ok(th && th.top10_ex_lp_pct !== null && th.top10_ex_lp_pct < 13);
  assert.ok(!JSON.stringify(th).includes("9xDJ3Tw1Vt3s81LbhVj6khHJKepJZ4mef5mBZgYLZTj5"));
  // RS: empty holder list → unknown, not 0.
  assert.equal(topHoldersSummary(fixture("top_holders_rs_empty.json")), null);
});

test("read inside the T0+24h window: every at24h value is filled and sourced", () => {
  const { at24h, sources } = buildAt24h(
    T0,
    LIVE.lagS,
    infoRead(DUE + 60, DUE - 3600),
    holdersRead(DUE + 61, DUE - 1800),
  );
  assert.equal(at24h.holders_count, 173);
  assert.equal(at24h.top10_share_pct, 95.1366);
  assert.equal(at24h.mint_revoked, true);
  assert.equal(at24h.freeze_revoked, true);
  assert.equal(at24h.honeypot, null); // "unknown" stays unknown
  assert.equal(at24h.gt_score, 50.39);
  assert.equal(at24h.dev_share_pct, 0); // a real reported 0.0, not a missing value
  assert.ok(at24h.top10_ex_lp_share_pct !== null);
  assert.deepEqual(
    sources.map((s) => s.part),
    ["token_info", "token_info.holders", "top_holders"],
  );
  assert.ok(sources.every((s) => s.fetched_at >= DUE && s.endpoint.startsWith("/onchain/")));
});

test("today's holder count never reaches the card: a late read leaves every at24h value unknown", () => {
  // The same responses read 3 days late (the worker was down): nothing is taken.
  const late = buildAt24h(
    T0,
    LIVE.lagS,
    infoRead(T0 + 4 * D, T0 + 4 * D),
    holdersRead(T0 + 4 * D, T0 + 4 * D),
  );
  assert.ok(Object.values(late.at24h).every((v) => v === null));
  assert.deepEqual(late.sources, []);
  // Read early (before T0+24h): also not a T0+24h value.
  const early = buildAt24h(T0, LIVE.lagS, infoRead(DUE - 60, DUE - 120), null);
  assert.ok(Object.values(early.at24h).every((v) => v === null));
  // Read on time, but the provider's holder figures are newer than the window: holders unknown,
  // security flags (no own timestamp, read on time) kept.
  const newer = buildAt24h(T0, LIVE.lagS, infoRead(DUE + 60, DUE + 2 * 3600), null);
  assert.equal(newer.at24h.holders_count, null);
  assert.equal(newer.at24h.top10_share_pct, null);
  assert.equal(newer.at24h.mint_revoked, true);
  // No provider timestamp at all: we cannot tell when the holder count is from → unknown.
  const noTs = buildAt24h(T0, LIVE.lagS, infoRead(DUE + 60, null), null);
  assert.equal(noTs.at24h.holders_count, null);
});

test("missing data is unknown, never 0 (RS: no holders, empty top holders)", () => {
  const rs: Read<TokenInfoBody> = {
    body: fixture("token_info_rs.json"),
    endpoint: "/onchain/networks/solana/tokens/x/info",
    fetchedAt: DUE + 30,
  };
  const empty: Read<TopHoldersBody> = {
    body: fixture("top_holders_rs_empty.json"),
    endpoint: "/onchain/networks/solana/tokens/x/top_holders?holders=40",
    fetchedAt: DUE + 30,
  };
  const { at24h, sources } = buildAt24h(T0, LIVE.lagS, rs, empty);
  assert.equal(at24h.holders_count, null);
  assert.equal(at24h.top10_share_pct, null);
  assert.equal(at24h.top10_ex_lp_share_pct, null);
  assert.equal(at24h.gt_score, 20.78);
  assert.deepEqual(
    sources.map((s) => s.part),
    ["token_info"],
  );
  // A failed request (null body) gives nothing at all.
  const none = buildAt24h(T0, LIVE.lagS, null, null);
  assert.ok(Object.values(none.at24h).every((v) => v === null));
});

test("the live card is the historical card plus at24h, and passes the leak guard", () => {
  const { at24h, sources } = buildAt24h(
    T0,
    LIVE.lagS,
    infoRead(DUE + 60, DUE - 3600),
    holdersRead(DUE + 61, DUE - 1800),
  );
  const built = buildLiveCard({
    venue: "pumpswap",
    series: SERIES,
    t0: T0,
    trades,
    at24h,
    at24hSources: sources,
    lagS: LIVE.lagS,
    leak: { strings: [POOL, TOKEN, "WOKE", "WOKE / SOL"], numbers: [1278.18, 1468.286196] },
  });
  assert.ok(built);
  const hist = buildCard({
    venue: "pumpswap",
    series: SERIES,
    t0: T0,
    graduatedInWindow: null,
    trades,
    liquidity: null,
  });
  const { at24h: block, ...rest } = built.card;
  assert.deepEqual(rest, hist?.card);
  assert.deepEqual(block, at24h);
  assert.equal(built.p0, hist?.p0);
  assert.match(built.sha256, /^[0-9a-f]{64}$/);
  for (const s of [POOL, TOKEN, "WOKE", "2026-"]) assert.ok(!built.snapshot.includes(s), s);
});

test("leak guard: at24h needs live provenance, allowed keys, on-time sources, no current values", () => {
  const { at24h, sources } = buildAt24h(T0, LIVE.lagS, infoRead(DUE + 60, DUE - 3600), null);
  const card = {
    ...buildCard({
      venue: "pumpswap",
      series: SERIES,
      t0: T0,
      graduatedInWindow: null,
      trades: null,
      liquidity: null,
    })?.card,
    at24h,
  };
  const ctx = { strings: [POOL, TOKEN], numbers: [T0] };
  const live = { t0: T0, maxLagS: LIVE.lagS, sources };
  assertNoLeak(card, ctx, live);
  // A historical card (no provenance) can never carry the block.
  assert.throws(() => assertNoLeak(card, ctx), /without live provenance/);
  // Today's holder count put into a card whose source was read days later.
  const lateSources = sources.map((s) => ({ ...s, fetched_at: T0 + 5 * D }));
  assert.throws(
    () =>
      assertNoLeak({ ...card, at24h: { ...at24h, holders_count: 9999 } }, ctx, {
        ...live,
        sources: lateSources,
      }),
    /not read at T0\+24h/,
  );
  // A value with no recorded source at all.
  assert.throws(
    () => assertNoLeak({ ...card, at24h: { ...at24h, top10_ex_lp_share_pct: 12.5 } }, ctx, live),
    /no recorded source/,
  );
  // Keys outside the allowlist, or strings (names, addresses) inside the block.
  assert.throws(
    () => assertNoLeak({ ...card, at24h: { ...at24h, reserve_usd: 5 } }, ctx, live),
    /forbidden key/,
  );
  assert.throws(
    () => assertNoLeak({ ...card, at24h: { ...at24h, gt_score: TOKEN } }, ctx, live),
    /unexpected string/,
  );
  // A number equal to a known current value (e.g. today's GT score) is refused.
  assert.throws(
    () => assertNoLeak(card, { ...ctx, numbers: [T0, 50.39] }, live),
    /current or absolute/,
  );
  // at24h is only allowed at the top level of the card.
  assert.throws(
    () => assertNoLeak({ ...card, price: { ...card.price, at24h } }, ctx, live),
    /leak/,
  );
});

test("pool info: venue and base-token checks, pre-check is lenient but real", () => {
  const info = poolInfoFields(fixture("pool_info_woke.json"));
  assert.ok(info);
  assert.equal(info.dex, "pumpswap");
  assert.equal(info.base_token, TOKEN);
  assert.equal(info.pool_created_at, Date.parse("2026-11-04T02:23:45Z") / 1000);
  assert.equal(ignoreReason(info, TOKEN), null);
  assert.match(
    ignoreReason(info, "So11111111111111111111111111111111111111112") ?? "",
    /base token/,
  );
  assert.match(ignoreReason({ ...info, dex: "pump-fun" }, TOKEN) ?? "", /not recorded live/);
  assert.match(ignoreReason({ ...info, dex: null }, TOKEN) ?? "", /unknown/);
  assert.equal(poolInfoFields({}), null);
  assert.equal(mayQualify(SERIES, T0).ok, true); // CRAIC: $18k, 21 active hours
  assert.equal(
    mayQualify(
      SERIES.map((c) => [c[0], c[1], c[2], c[3], c[4], c[5] / 10] as Candle),
      T0,
    ).ok,
    false,
  );
  assert.equal(mayQualify([], T0).ok, false);
});
