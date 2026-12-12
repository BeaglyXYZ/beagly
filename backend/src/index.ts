import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { dbDailySource } from "./actions/db-source.ts";
import { dailyActions } from "./actions/index.ts";
import { cg } from "./coingecko/client.ts";
import { openDb } from "./data/db.ts";
import { env } from "./env.ts";

const app = new Hono();
app.use("/v1/*", cors({ origin: env.FRONTEND_ORIGIN }));

app.get("/health", (c) => c.json({ ok: true }));

// Daily Challenge Blink (Solana Actions): /actions.json and /api/actions/*, own CORS.
app.route(
  "/",
  dailyActions({
    rpcUrl: env.SOLANA_RPC_URL,
    programId: env.BEAGLY_PROGRAM_ID,
    publicUrl: env.PUBLIC_API_URL,
    appUrl: env.FRONTEND_ORIGIN,
    // The published Practice set, read-only. Without DATABASE_URL: "no challenge today".
    ...(env.DATABASE_URL
      ? { source: dbDailySource(openDb(env.DATABASE_URL, "dataset", { readOnly: true })) }
      : {}),
  }),
);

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
