import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { cg } from "./coingecko/client.ts";
import { env } from "./env.ts";

const app = new Hono();
app.use("/v1/*", cors({ origin: env.FRONTEND_ORIGIN }));

app.get("/health", (c) => c.json({ ok: true }));

// Liveness of the upstream, without exposing anything about the key.
app.get("/v1/health/coingecko", async (c) => {
  try {
    await cg<{ gecko_says: string }>("/ping");
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false }, 502);
  }
});

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`beagly backend on http://localhost:${info.port}`);
});
