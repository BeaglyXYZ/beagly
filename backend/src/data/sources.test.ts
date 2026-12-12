import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPublicSource, endpointTemplate, publicSources } from "./sources.ts";

const POOL = "oq3kQwhTHXf5PZX1MqLaCfT4kGtk7dDoFfZRQcnjGeh";
const stored = [
  {
    part: "price,volume,chart",
    endpoint: `/onchain/networks/solana/pools/${POOL}/ohlcv/hour?before_timestamp=1798614575&limit=1000&currency=usd`,
    fetched_at: "2026-12-12T14:09:55.491Z",
  },
  {
    part: "trades",
    endpoint: `/onchain/networks/solana/pools/${POOL}/trades/range?from=1795936175&to=1795957774&per_page=300`,
    fetched_at: "2026-12-12T14:44:35.995Z",
  },
  {
    part: "liquidity",
    endpoint: `/onchain/networks/solana/pools/${POOL}/liquidity_events?page=2`,
    fetched_at: "2026-12-12T15:00:00.000Z",
  },
];

test("templates drop the address and the query", () => {
  assert.equal(
    endpointTemplate(stored[0]?.endpoint as string),
    "/onchain/networks/solana/pools/{pool}/ohlcv/hour",
  );
  assert.equal(
    endpointTemplate(`/onchain/networks/solana/tokens/${POOL}/info`),
    "/onchain/networks/solana/tokens/{token}/info",
  );
  assert.equal(endpointTemplate(`/x/${POOL}`), "/x/{address}");
});

test("public sources keep part and window, and nothing that names or dates the token", () => {
  const p = publicSources(stored);
  assert.deepEqual(
    p.map((s) => [s.part, s.endpoint]),
    [
      ["price,volume,chart", "/onchain/networks/solana/pools/{pool}/ohlcv/hour"],
      ["trades", "/onchain/networks/solana/pools/{pool}/trades/range"],
      ["liquidity", "/onchain/networks/solana/pools/{pool}/liquidity_events"],
    ],
  );
  const text = JSON.stringify(p);
  for (const bad of [POOL, "1798614575", "1795936175", "2026-12-12", "fetched_at", "?"])
    assert.ok(!text.includes(bad), `found ${bad}`);
  assert.match(p[0]?.window ?? "", /24 hours after launch/);
});

test("the check refuses addresses, times, dates, queries and banned names", () => {
  const ok = publicSources(stored)[0];
  assert.ok(ok);
  assert.doesNotThrow(() => assertPublicSource(ok));
  for (const endpoint of [
    `/pools/${POOL}`,
    "/x?y=1",
    "/x/1798614575",
    "/x/2026-12-12",
    "/pools/JPM/ohlcv",
  ])
    assert.throws(() => assertPublicSource({ ...ok, endpoint }), /leak/);
  assert.throws(() => assertPublicSource({ ...ok, endpoint: "/pools/jpm" }), /leak/);
  assert.throws(() => assertPublicSource({ ...ok, window: "JPM first day" }), /leak/);
  assert.throws(() => assertPublicSource({ ...ok, part: "JPM" }), /leak/);
});
