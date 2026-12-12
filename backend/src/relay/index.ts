import { type Context, Hono } from "hono";
import { z } from "zod";
import type { Relayer } from "./relayer.ts";
import { RelayError } from "./validate.ts";

export { createRelayer, DEFAULT_RELAY_LIMITS, type Relayer } from "./relayer.ts";
export { RelayError } from "./validate.ts";

const body = z.object({ tx: z.string().min(1).max(4096) });

export function clientIp(c: Context): string {
  const hops = (c.req.header("x-forwarded-for") ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return hops[hops.length - 1] ?? env?.incoming?.socket?.remoteAddress ?? "unknown";
}

const fail = (c: Context, e: unknown) => {
  if (e instanceof RelayError)
    return c.json({ error: { code: e.code, message: e.message } }, e.status);
  console.error(`relay: ${(e as Error).message}`);
  return c.json(
    { error: { code: "internal", message: "Something went wrong. Please try again." } },
    500,
  );
};

export function relayApi(relayer: Relayer) {
  const app = new Hono();
  app.get("/v1/relay", (c) => c.json(relayer.info()));
  for (const [path, run] of [
    ["/v1/relay/quick/deal", relayer.deal],
    ["/v1/relay/quick", relayer.predict],
    ["/v1/relay/deposit", relayer.deposit],
  ] as const)
    app.post(path, async (c) => {
      const parsed = body.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        return c.json(
          { error: { code: "bad_tx", message: "Send { tx } with one base64 transaction." } },
          400,
        );
      try {
        return c.json(await run(parsed.data.tx, clientIp(c)));
      } catch (e) {
        return fail(c, e);
      }
    });
  return app;
}
