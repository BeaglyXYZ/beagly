import { type Context, Hono } from "hono";
import { z } from "zod";
import type { Relayer } from "./relayer.ts";
import { isRpcBusy, rpcBusyResponse } from "./rpc.ts";
import { RelayError } from "./validate.ts";

export { createRelayer, DEFAULT_RELAY_LIMITS, type Relayer } from "./relayer.ts";
export { RelayError } from "./validate.ts";

const body = z.object({ tx: z.string().min(1).max(4096) });

/**
 * The caller's IP for rate limits. `proxyHops` = trusted proxies in front of the app, each
 * appending one X-Forwarded-For entry (`TRUSTED_PROXY_HOPS`; 1 = Caddy on the same host, the app
 * bound to 127.0.0.1 so nothing reaches it around Caddy). The client is the entry the outermost
 * trusted proxy appended; entries before it are client-written and ignored. 0 = no proxy: the
 * socket address, X-Forwarded-For ignored.
 */
export function clientIp(c: Context, proxyHops = 1): string {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  const socket = env?.incoming?.socket?.remoteAddress ?? "unknown";
  if (proxyHops <= 0) return socket;
  const hops = (c.req.header("x-forwarded-for") ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  return hops[hops.length - proxyHops] ?? socket;
}

const fail = (c: Context, e: unknown) => {
  if (e instanceof RelayError)
    return c.json({ error: { code: e.code, message: e.message }, ...e.extra }, e.status);
  if (isRpcBusy(e)) return rpcBusyResponse(c);
  console.error(`relay: ${(e as Error).message}`);
  return c.json(
    { error: { code: "internal", message: "Something went wrong. Please try again." } },
    500,
  );
};

export function relayApi(relayer: Relayer, o: { proxyHops?: number } = {}) {
  const app = new Hono();
  app.get("/v1/relay", (c) => c.json(relayer.info()));
  for (const [path, run] of [
    ["/v1/relay/quick/deal", relayer.deal],
    ["/v1/relay/quick", relayer.predict],
    ["/v1/relay/deposit", relayer.deposit],
    ["/v1/relay/session", relayer.session],
    ["/v1/relay/withdraw", relayer.withdraw],
  ] as const)
    app.post(path, async (c) => {
      const parsed = body.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        return c.json(
          { error: { code: "bad_tx", message: "Send { tx } with one base64 transaction." } },
          400,
        );
      try {
        return c.json(await run(parsed.data.tx, clientIp(c, o.proxyHops)));
      } catch (e) {
        return fail(c, e);
      }
    });
  return app;
}
