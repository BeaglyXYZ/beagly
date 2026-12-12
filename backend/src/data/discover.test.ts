import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "../../test/fixtures.ts";
import {
  filterPage,
  type MfResponse,
  mondayOf,
  orderWindows,
  planWindows,
  relativeHours,
  samplePools,
} from "./discover.ts";

const H = 3600_000;
const D = 24 * H;
const NOW = Date.parse("2026-12-12T10:30:00Z");

test("planWindows covers 31–180 days with aligned 6h windows", () => {
  const ws = planWindows(NOW, 31, 180, 6);
  assert.ok(ws.length > 590 && ws.length <= 596, `${ws.length} windows`);
  for (const w of ws) {
    assert.equal(w.end - w.start, 6 * H);
    assert.equal(w.start % (6 * H), 0);
    assert.ok(w.start >= NOW - 180 * D && w.end <= NOW - 31 * D);
  }
});

test("mondayOf returns the UTC Monday of the week", () => {
  assert.equal(mondayOf(Date.parse("2026-11-11T17:37:42Z")), "2026-11-09"); // a Wednesday
  assert.equal(mondayOf(Date.parse("2026-11-09T00:00:00Z")), "2026-11-09");
  assert.equal(mondayOf(Date.parse("2026-11-15T23:59:59Z")), "2026-11-09");
});

test("orderWindows is deterministic and interleaves launch weeks", () => {
  const ws = planWindows(NOW, 31, 180, 6);
  const a = orderWindows(ws, "s1", "pumpswap");
  assert.deepEqual(a, orderWindows(ws, "s1", "pumpswap"));
  assert.notDeepEqual(a, orderWindows(ws, "s1", "raydium"));
  assert.equal(new Set(a.map((w) => w.start)).size, ws.length);
  const weeks = new Set(ws.map((w) => w.week)).size;
  // The first `weeks` windows visit every week once.
  assert.equal(new Set(a.slice(0, weeks).map((w) => w.week)).size, weeks);
});

test("relativeHours stays inside the absolute window", () => {
  const w = {
    start: NOW - 40 * D - 30 * 60_000,
    end: NOW - 40 * D + 6 * H - 30 * 60_000,
    week: "",
  };
  const r = relativeHours(NOW, w);
  assert.ok(NOW - r.hour_min * H <= w.end, "newest edge not after window end");
  assert.ok(NOW - r.hour_max * H >= w.start, "oldest edge not before window start");
  assert.ok(r.hour_max > r.hour_min);
});

test("filterPage keeps pools inside the window and drops established tokens", () => {
  const body = fixture<MfResponse>("megafilter_pumpswap.json");
  const all = {
    start: Date.parse("2026-11-11T00:00:00Z"),
    end: Date.parse("2026-11-12T00:00:00Z"),
    week: "",
  };
  const r = filterPage(body, all, new Date("2026-12-11T18:00:00Z"));
  assert.equal(r.all, 20);
  assert.equal(r.kept.length, 19, "one base token has a coingecko_coin_id");
  for (const p of r.kept) {
    assert.equal(p.dex, "pumpswap");
    assert.equal(p.base_coingecko_coin_id, null);
    assert.equal(p.now_snapshot.as_of, "2026-12-11T18:00:00.000Z");
  }
  const narrow = { start: Date.parse("2026-11-11T17:00:00Z"), end: all.end, week: "" };
  const n = filterPage(body, narrow, new Date());
  assert.ok(n.kept.length < r.kept.length);
  for (const p of n.kept) assert.ok(Date.parse(p.pool_created_at) >= narrow.start);
});

test("samplePools is a deterministic subset", () => {
  const pools = Array.from({ length: 20 }, (_, i) => ({ pool_address: `p${i}` }));
  const a = samplePools(pools, 5, "seed");
  assert.equal(a.length, 5);
  assert.deepEqual(a, samplePools(pools, 5, "seed"));
  assert.notDeepEqual(a, samplePools(pools, 5, "other"));
});
