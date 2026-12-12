import assert from "node:assert/strict";
import { test } from "node:test";
import { createLimiter } from "./limiter.ts";

test("allows max hits per key inside the window, then frees the key when the window slides", () => {
  let t = 1_000;
  const l = createLimiter({ max: 2, windowMs: 60_000, now: () => t });
  assert.equal(l.take("a"), true);
  assert.equal(l.take("a"), true);
  assert.equal(l.take("a"), false);
  assert.equal(l.take("b"), true);
  t += 60_001;
  assert.equal(l.take("a"), true);
});

test("a single-flight lock refuses the same key until it is released", () => {
  const l = createLimiter({ max: 10, windowMs: 1_000 });
  assert.equal(l.lock("deal:1"), true);
  assert.equal(l.lock("deal:1"), false);
  l.unlock("deal:1");
  assert.equal(l.lock("deal:1"), true);
});
