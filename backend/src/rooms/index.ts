import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { clientIp } from "../relay/index.ts";
import { createLimiter } from "../relay/limiter.ts";
import { isRpcBusy, rpcBusyResponse } from "../relay/rpc.ts";
import { RelayError } from "../relay/validate.ts";
import type { Rooms } from "./service.ts";

export { createRooms, DEFAULT_ROOM_LIMITS, type Rooms } from "./service.ts";
export { createRoomWorker } from "./worker.ts";

const txBody = z.object({ tx: z.string().min(1).max(4096) });
const joinBody = txBody.extend({ code: z.string().max(16).optional() });
const pickBody = txBody.extend({
  side: z.enum(["RUG", "RUN"]),
  salt: z.string().max(64),
});

const fail = (c: Context, e: unknown) => {
  if (e instanceof RelayError)
    return c.json({ error: { code: e.code, message: e.message } }, e.status);
  if (isRpcBusy(e)) return rpcBusyResponse(c);
  console.error(`rooms: ${(e as Error).message}`);
  return c.json(
    { error: { code: "internal", message: "Something went wrong. Please try again." } },
    500,
  );
};

const badBody = (c: Context, what: string) =>
  c.json({ error: { code: "bad_tx", message: `Send ${what}.` } }, 400);

export interface RoomsApiOptions {
  pollMs?: number;
  pingMs?: number;
  maxStreams?: number;
  maxStreamsPerIp?: number;
  maxStreamSecs?: number;
  lookupsPerIpPerMinute?: number;
}

export function roomsApi(rooms: Rooms, o: RoomsApiOptions = {}) {
  const app = new Hono();
  const pollMs = o.pollMs ?? 1_000;
  const pingMs = o.pingMs ?? 15_000;
  const maxStreams = o.maxStreams ?? 1_000;
  const maxPerIp = o.maxStreamsPerIp ?? 8;
  const maxSecs = o.maxStreamSecs ?? 2 * 3600;
  const lookups = createLimiter({ max: o.lookupsPerIpPerMinute ?? 30, windowMs: 60_000 });
  const streams = new Map<string, number>();
  let open = 0;

  app.get("/v1/rooms", async (c) => {
    try {
      return c.json({ rooms: await rooms.list() });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/v1/rooms/code/:code", async (c) => {
    if (!lookups.take(clientIp(c)))
      return fail(c, new RelayError(429, "rate_limited", "Too many tries. Slow down a little."));
    try {
      return c.json({ room: await rooms.state(await rooms.byCode(c.req.param("code"))) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/v1/rooms/private", async (c) => {
    const parsed = txBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badBody(c, "{ tx } with one base64 transaction");
    try {
      return c.json(await rooms.createPrivate(parsed.data.tx, clientIp(c)));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/v1/rooms/:address", async (c) => {
    try {
      return c.json({ room: await rooms.state(c.req.param("address")) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/v1/rooms/:address/join", async (c) => {
    const parsed = joinBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badBody(c, "{ tx, code? }");
    try {
      return c.json(
        await rooms.join(c.req.param("address"), parsed.data.tx, parsed.data.code, clientIp(c)),
      );
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/v1/rooms/:address/pick", async (c) => {
    const parsed = pickBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badBody(c, "{ tx, side, salt }");
    const { tx, side, salt } = parsed.data;
    try {
      return c.json(await rooms.pick(c.req.param("address"), tx, side, salt, clientIp(c)));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/v1/rooms/:address/events", async (c) => {
    const addr = c.req.param("address");
    const ip = clientIp(c);
    let first: string;
    try {
      first = JSON.stringify(await rooms.state(addr));
    } catch (e) {
      return fail(c, e);
    }
    if (open >= maxStreams || (streams.get(ip) ?? 0) >= maxPerIp)
      return fail(c, new RelayError(429, "rate_limited", "Too many open room streams."));
    open++;
    streams.set(ip, (streams.get(ip) ?? 0) + 1);
    return streamSSE(c, async (s) => {
      const until = Date.now() + maxSecs * 1000;
      let last = first;
      let lastPing = Date.now();
      let closed = false;
      s.onAbort(() => {
        closed = true;
      });
      try {
        await s.writeSSE({ event: "room", data: first });
        while (!closed && Date.now() < until) {
          await s.sleep(pollMs);
          let gone = false;
          const next = await rooms
            .state(addr)
            .then((v) => JSON.stringify(v))
            .catch((e: unknown) => {
              gone = e instanceof RelayError && e.code === "no_room";
              return null;
            });
          if (gone) break;
          if (next && next !== last) {
            last = next;
            await s.writeSSE({ event: "room", data: next });
          } else if (Date.now() - lastPing >= pingMs) {
            lastPing = Date.now();
            await s.writeSSE({ event: "ping", data: "" });
          }
          const status = (JSON.parse(last) as { status: string }).status;
          if (status === "finished" || status === "cancelled") break;
        }
      } finally {
        open--;
        const n = (streams.get(ip) ?? 1) - 1;
        if (n <= 0) streams.delete(ip);
        else streams.set(ip, n);
      }
    });
  });

  return app;
}
