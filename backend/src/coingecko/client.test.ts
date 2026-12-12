import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BudgetExceededError,
  buildPath,
  type CallRecord,
  CoinGeckoClient,
  CoinGeckoError,
  RateLimiter,
} from "./client.ts";

const KEY = "CG-test-key-that-must-never-leak-0123456789";

function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
  };
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

function fakeFetch(replies: Reply[]) {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fn = (async (url: string | URL, init?: RequestInit) => {
    seen.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    const r = replies.shift();
    if (!r) throw new Error("no more replies");
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers });
  }) as typeof fetch;
  return { fn, seen };
}

function client(
  replies: Reply[],
  extra: Partial<ConstructorParameters<typeof CoinGeckoClient>[0]> = {},
) {
  const clock = fakeClock();
  const calls: CallRecord[] = [];
  const f = fakeFetch(replies);
  const c = new CoinGeckoClient({
    apiKey: KEY,
    baseUrl: "https://pro-api.coingecko.com/api/v3",
    fetch: f.fn,
    sleep: clock.sleep,
    now: clock.now,
    recorder: (r) => {
      calls.push(r);
    },
    baseBackoffMs: 100,
    ...extra,
  });
  return { c, calls, clock, seen: f.seen };
}

test("rate limiter spaces request starts at 60s/rpm", async () => {
  const clock = fakeClock();
  const lim = new RateLimiter(400, clock.now, clock.sleep);
  const starts: number[] = [];
  for (let i = 0; i < 5; i++) {
    await lim.acquire();
    starts.push(clock.now());
  }
  const gaps = starts.slice(1).map((s, i) => s - (starts[i] as number));
  assert.deepEqual(gaps, [150, 150, 150, 150]);
});

test("rate limiter never allows more than rpm starts in a 60s window", async () => {
  const clock = fakeClock();
  const lim = new RateLimiter(400, clock.now, clock.sleep);
  const starts: number[] = [];
  for (let i = 0; i < 1000; i++) {
    await lim.acquire();
    starts.push(clock.now());
  }
  let maxInWindow = 0;
  for (let i = 0, j = 0; i < starts.length; i++) {
    while ((starts[i] as number) - (starts[j] as number) >= 60_000) j++;
    maxInWindow = Math.max(maxInWindow, i - j + 1);
  }
  assert.ok(maxInWindow <= 400, `max ${maxInWindow} starts in 60s`);
});

test("buildPath fills params, encodes them and drops empty query values", () => {
  const p = buildPath({
    task: "t",
    endpoint: "/onchain/networks/solana/pools/{pool}/ohlcv/hour",
    params: { pool: "abc" },
    query: { limit: 1000, before_timestamp: 5, cursor: undefined, x: null },
  });
  assert.equal(p, "/onchain/networks/solana/pools/abc/ohlcv/hour?limit=1000&before_timestamp=5");
  assert.throws(() => buildPath({ task: "t", endpoint: "/a/{b}" }), /missing path param b/);
});

test("sends the key only as a header and records the call", async () => {
  const { c, calls, seen } = client([{ status: 200, body: { data: [1] } }]);
  const r = await c.get<{ data: number[] }>({ task: "unit", endpoint: "/ping" });
  assert.deepEqual(r.data, { data: [1] });
  assert.equal(seen[0]?.headers["x-cg-pro-api-key"], KEY);
  assert.ok(!seen[0]?.url.includes(KEY));
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.status, 200);
  assert.equal(calls[0]?.credits, 1);
  assert.equal(calls[0]?.task, "unit");
});

test("retries 429 and 5xx with backoff, honouring Retry-After", async () => {
  const { c, calls, clock } = client([
    { status: 429, headers: { "retry-after": "2" } },
    { status: 503 },
    { status: 200, body: { ok: true } },
  ]);
  const r = await c.get<{ ok: boolean }>({ task: "unit", endpoint: "/ping" });
  assert.equal(r.data.ok, true);
  assert.deepEqual(
    calls.map((x) => [x.status, x.attempt, x.credits]),
    [
      [429, 1, 0],
      [503, 2, 0],
      [200, 3, 1],
    ],
  );
  assert.ok(clock.sleeps.includes(2000), "Retry-After of 2 s was honoured");
});

test("retries network errors and gives up with CoinGeckoError", async () => {
  const { c, calls } = client([new TypeError("fetch failed"), { status: 500 }, { status: 502 }], {
    maxAttempts: 3,
  });
  await assert.rejects(c.get({ task: "unit", endpoint: "/ping" }), (e: unknown) => {
    assert.ok(e instanceof CoinGeckoError);
    assert.equal(e.status, 502);
    return true;
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[0]?.status, 0);
});

test("does not retry a 4xx and returns it from request()", async () => {
  const { c, calls } = client([
    { status: 400, body: { status: { error_message: "not tracked for this DEX" } } },
  ]);
  const r = await c.request({ task: "unit", endpoint: "/x" });
  assert.equal(r.status, 400);
  assert.equal(r.ok, false);
  assert.equal(r.errorText, "not tracked for this DEX");
  assert.equal(calls.length, 1);
  await assert.rejects(
    client([{ status: 404 }]).c.get({ task: "unit", endpoint: "/x" }),
    CoinGeckoError,
  );
});

test("stops at the call budget, retries included", async () => {
  const { c } = client([{ status: 429 }, { status: 429 }, { status: 200 }], { maxCalls: 2 });
  await assert.rejects(c.get({ task: "unit", endpoint: "/ping" }), BudgetExceededError);
  assert.equal(c.callsSent, 2);
});

test("the key never appears in errors, call records or console output", async () => {
  const logged: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  for (const k of ["log", "error", "warn"] as const)
    console[k] = (...a: unknown[]) => {
      logged.push(a.map(String).join(" "));
    };
  try {
    // Upstream echoes the key back in a body and in a network error message.
    const { c, calls } = client(
      [
        new Error(`connect failed for header x-cg-pro-api-key=${KEY}`),
        { status: 401, body: { status: { error_message: `invalid key ${KEY}` } } },
      ],
      { maxAttempts: 2 },
    );
    let thrown: unknown;
    try {
      await c.get({ task: "unit", endpoint: "/ping" });
    } catch (e) {
      thrown = e;
      console.error(e);
    }
    assert.ok(thrown instanceof CoinGeckoError);
    const all = [
      String(thrown),
      (thrown as Error).message,
      (thrown as Error).stack ?? "",
      JSON.stringify(calls),
      ...logged,
    ].join("\n");
    assert.ok(!all.includes(KEY), "key leaked");
    assert.ok(all.includes("[redacted]"));
  } finally {
    Object.assign(console, orig);
  }
});

test("constructing without a key fails", () => {
  assert.throws(() => new CoinGeckoClient({ apiKey: "", baseUrl: "https://x" }), /key missing/);
});

test("concurrency cap limits requests in flight", async () => {
  let inFlight = 0;
  let peak = 0;
  const f = (async () => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const c = new CoinGeckoClient({
    apiKey: KEY,
    baseUrl: "https://x",
    fetch: f,
    concurrency: 3,
    rpm: 500,
    sleep: async () => {},
    now: () => 0,
  });
  await Promise.all(Array.from({ length: 12 }, () => c.get({ task: "u", endpoint: "/p" })));
  assert.equal(peak, 3);
});
