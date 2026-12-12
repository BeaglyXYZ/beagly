import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { clientIp } from "./index.ts";

test("the client IP is the last X-Forwarded-For hop, the one the proxy appended", async () => {
  const app = new Hono();
  app.get("/", (c) => c.text(clientIp(c)));
  const ip = async (h?: string) =>
    (await app.request("/", h ? { headers: { "x-forwarded-for": h } } : {})).text();
  assert.equal(await ip("1.1.1.1, 9.9.9.9"), "9.9.9.9");
  assert.equal(await ip(" 8.8.8.8 "), "8.8.8.8");
  assert.equal(await ip(), "unknown");
});

test("with two trusted proxies the client is the second-to-last hop; with none XFF is ignored", async () => {
  const app = new Hono();
  app.get("/2", (c) => c.text(clientIp(c, 2)));
  app.get("/0", (c) => c.text(clientIp(c, 0)));
  const ip = async (path: string, h: string) =>
    (await app.request(path, { headers: { "x-forwarded-for": h } })).text();
  assert.equal(await ip("/2", "6.6.6.6, 1.1.1.1, 9.9.9.9"), "1.1.1.1");
  assert.equal(await ip("/2", "9.9.9.9"), "unknown");
  assert.equal(await ip("/0", "6.6.6.6"), "unknown");
});
