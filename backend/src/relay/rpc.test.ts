import assert from "node:assert/strict";
import { test } from "node:test";
import { SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } from "@solana/kit";
import { Hono } from "hono";
import { backoffMs, isRpcBusy, rpcBusyResponse } from "./rpc.ts";

const httpError = (statusCode: number) =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(),
    message: statusCode === 429 ? "Too Many Requests" : "Bad Gateway",
    statusCode,
  });

test("isRpcBusy is true for HTTP 429 only, also when wrapped as a cause", () => {
  assert.equal(isRpcBusy(httpError(429)), true);
  assert.equal(isRpcBusy(new Error("fetch failed", { cause: httpError(429) })), true);
  assert.equal(isRpcBusy(httpError(502)), false);
  assert.equal(isRpcBusy(new Error("429 in the text is not enough")), false);
  assert.equal(isRpcBusy(undefined), false);
});

test("backoffMs doubles per busy run, caps, and never goes below the interval", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 10].map((n) => backoffMs(5_000, n)),
    [5_000, 10_000, 20_000, 30_000, 30_000, 30_000],
  );
  assert.equal(backoffMs(60_000, 3), 60_000);
});

test("rpcBusyResponse is a 503 rpc_busy with Retry-After", async () => {
  const app = new Hono().get("/", (c) => rpcBusyResponse(c));
  const res = await app.request("/");
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "5");
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, "rpc_busy");
});
