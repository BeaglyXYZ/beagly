import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  filterMessage,
  type NewPool,
  openNewTokenStream,
  parseNewTokenEvent,
  subscribeMessage,
} from "./sources.ts";

// 25 s of the real stream (OnchainNewToken + one OnchainPoolStats subscription), recorded
// 11 Dec 2026: docs/research/coingecko-token-holders-wallet.md §6.
const LINES = readFileSync(
  join(import.meta.dirname, "..", "..", "test", "fixtures", "ws_onchain_new_token.txt"),
  "utf8",
)
  .split("\n")
  .filter(Boolean);

test("recorded stream: dex_new and launchpad_graduated are pools to record, the rest is not", () => {
  const pools = LINES.map(parseNewTokenEvent).filter((p): p is NewPool => p !== null);
  assert.equal(pools.length, 4); // 10 launchpad_new, control messages and G5 stats are skipped
  assert.deepEqual(pools.map((p) => p.event_type).sort(), [
    "dex_new",
    "dex_new",
    "launchpad_graduated",
    "launchpad_graduated",
  ]);
  const g = pools.find((p) => p.event_type === "launchpad_graduated");
  assert.ok(g?.from_pool, "graduation keeps the launchpad pool it came from");
  for (const p of pools) {
    assert.equal(p.origin, "ws");
    assert.equal(p.dex, null); // the event carries no DEX: read from pool info at T0+24h
    assert.ok(p.t0 > 1_790_000_000);
    assert.equal(p.source_endpoint, "wss:OnchainNewToken");
  }
});

test("bad or foreign events are dropped", () => {
  const ok = {
    c: "G4",
    ty: "dex_new",
    n: "solana",
    ta: "B49E8KKXh7Bo8APtNNUVXfKU98hpj2UDB4uVWRvupump",
    pa: "721RDkd8t5oo4xCQEBZehRQfc3g2S2EafttfHiqFu7uV",
    t: 1797011497,
    tn: null,
    tsy: null,
    fpa: null,
  };
  assert.ok(parseNewTokenEvent(JSON.stringify(ok)));
  for (const bad of [
    { ...ok, n: "base" },
    { ...ok, ty: "launchpad_new" },
    { ...ok, pa: null }, // graduated, destination not known yet
    { ...ok, ta: "So11111111111111111111111111111111111111112" },
    { ...ok, t: "1797011497" },
    { ...ok, c: "G5" },
  ])
    assert.equal(parseNewTokenEvent(JSON.stringify(bad)), null, JSON.stringify(bad));
  assert.equal(parseNewTokenEvent("not json"), null);
  assert.equal(parseNewTokenEvent("null"), null);
  const p = parseNewTokenEvent(JSON.stringify(ok));
  assert.equal(p?.token_name, null); // tn/tsy may be null for brand-new tokens
});

test("subscribe and set_filter messages follow the documented shape", () => {
  const s = JSON.parse(subscribeMessage());
  assert.equal(s.command, "subscribe");
  assert.deepEqual(JSON.parse(s.identifier), { channel: "OnchainNewToken" });
  const f = JSON.parse(filterMessage());
  assert.equal(f.command, "message");
  assert.deepEqual(JSON.parse(f.data), {
    network_ids: ["solana"],
    event_types: ["dex_new", "launchpad_graduated"],
    action: "set_filter",
  });
});

class FakeWS {
  static instances: FakeWS[] = [];
  sent: string[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(url: string) {
    this.url = url;
    FakeWS.instances.push(this);
  }
  send(m: string) {
    this.sent.push(m);
  }
  close() {}
}

test("stream: subscribes, sets the filter on confirmation, registers pools, reconnects, never logs the key", async () => {
  FakeWS.instances = [];
  const got: NewPool[] = [];
  const logs: string[] = [];
  const key = "CG-secret-key-for-test";
  const s = openNewTokenStream({
    url: "wss://stream.example/v1",
    apiKey: key,
    onPool: (p) => {
      got.push(p);
    },
    log: (m) => logs.push(m),
    WebSocketImpl: FakeWS as unknown as typeof WebSocket,
    minBackoffMs: 1,
    maxBackoffMs: 2,
  });
  const ws = FakeWS.instances[0] as FakeWS;
  assert.ok(ws.url.includes("x_cg_pro_api_key="));
  ws.onopen?.();
  assert.deepEqual(ws.sent, [subscribeMessage()]);
  for (const l of LINES) ws.onmessage?.({ data: l });
  await new Promise((r) => setImmediate(r));
  assert.ok(ws.sent.includes(filterMessage()));
  assert.equal(got.length, 4);
  ws.onmessage?.({ data: `{"code":4001,"message":"bad key ${key}"}` });
  ws.onclose?.({ code: 1006 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(FakeWS.instances.length, 2, "reconnected");
  assert.equal(s.stats().pools, 4);
  s.stop();
  assert.ok(logs.length > 0);
  assert.ok(
    logs.every((l) => !l.includes(key)),
    "key never logged",
  );
});
