import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { BODY_LIMIT_BYTES, bodyLimitJson, frontendOrigins } from "./http.ts";

const app = new Hono();
app.use("/v1/*", bodyLimitJson);
app.post("/v1/echo", async (c) => c.json({ n: JSON.stringify(await c.req.json()).length }));

const post = (body: string | ReadableStream, headers: Record<string, string> = {}) =>
  app.request("/v1/echo", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
    duplex: "half",
  } as RequestInit);

test("the limit is 16 KB", () => {
  assert.equal(BODY_LIMIT_BYTES, 16 * 1024);
});

test("a small JSON body passes", async () => {
  const r = await post(JSON.stringify({ a: "x".repeat(1000) }));
  assert.equal(r.status, 200);
});

test("a body over 16 KB is refused with 413 JSON, with or without content-length", async () => {
  for (const size of [16 * 1024 + 1, 150 * 1024, 5 * 1024 * 1024]) {
    const r = await post(JSON.stringify({ a: "x".repeat(size) }));
    assert.equal(r.status, 413, `size ${size}`);
    assert.deepEqual(await r.json(), {
      error: { code: "payload_too_large", message: "The request body is larger than 16 KB." },
    });
  }
  const chunk = new TextEncoder().encode("x".repeat(8 * 1024));
  const stream = new ReadableStream({
    start(c) {
      for (let i = 0; i < 4; i++) c.enqueue(chunk);
      c.close();
    },
  });
  const r = await post(stream);
  assert.equal(r.status, 413);
});

test("FRONTEND_ORIGIN takes a comma list: the first is the app, all are CORS origins", () => {
  assert.deepEqual(frontendOrigins("https://app.beagly.xyz, http://localhost:3000 ,"), [
    "https://app.beagly.xyz",
    "http://localhost:3000",
  ]);
  assert.deepEqual(frontendOrigins("http://localhost:3000"), ["http://localhost:3000"]);
});
