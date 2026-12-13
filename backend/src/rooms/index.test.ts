import assert from "node:assert/strict";
import { test } from "node:test";
import { RelayError } from "../relay/validate.ts";
import { roomsApi } from "./index.ts";
import type { Rooms } from "./service.ts";

test("the lobby stream ends when the room account is gone", async () => {
  let calls = 0;
  const rooms = {
    state: async () => {
      calls++;
      if (calls > 2) throw new RelayError(404, "no_room", "No such room.");
      return { address: "R", status: "open", round: calls };
    },
  } as unknown as Rooms;
  const app = roomsApi(rooms, { pollMs: 10, pingMs: 10_000, maxStreamSecs: 5 });
  const res = await app.request("/v1/rooms/R/events", {
    headers: { "x-forwarded-for": "100.70.0.1" },
  });
  assert.equal(res.status, 200);
  const t0 = Date.now();
  const text = await res.text();
  assert.ok(Date.now() - t0 < 2_000, "the stream should close at once");
  assert.equal(text.match(/event: room/g)?.length, 2);
});
