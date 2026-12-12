import assert from "node:assert/strict";
import { test } from "node:test";
import { streaks } from "./streak.ts";

test("no predictions: no streak", () => {
  assert.deepEqual(streaks([]), { current: 0, best: 0 });
});

test("the current streak counts right picks since the last wrong one", () => {
  assert.deepEqual(streaks([true, true, false, true]), { current: 1, best: 2 });
  assert.deepEqual(streaks([true, true, true]), { current: 3, best: 3 });
});

test("a wrong last pick ends the current streak, the best one stays", () => {
  assert.deepEqual(streaks([true, true, true, true, false]), { current: 0, best: 4 });
  assert.deepEqual(streaks([false, false]), { current: 0, best: 0 });
});
