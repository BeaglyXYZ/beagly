import { BEAGLY_PROGRAM_ADDRESS } from "@beagly/client";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { dbDailySource } from "./actions/db-source.ts";
import { dailyActions } from "./actions/index.ts";
import { cardApi, rpcChainReader } from "./api/index.ts";
import { cg } from "./coingecko/client.ts";
import { openDb } from "./data/db.ts";
import { env } from "./env.ts";

const app = new Hono();
app.use("/v1/*", cors({ origin: env.FRONTEND_ORIGIN }));

const dataset = env.DATABASE_URL
  ? openDb(env.DATABASE_URL, env.DATASET_SCHEMA, { readOnly: true })
  : null;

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
    ...(dataset ? { source: dbDailySource(dataset) } : {}),
  }),
);

if (env.DATABASE_URL && dataset)
  app.route(
    "/",
    cardApi({
      dataset,
      game: openDb(env.DATABASE_URL, env.GAME_SCHEMA, { readOnly: true }),
      chain: rpcChainReader(env.SOLANA_RPC_URL, env.BEAGLY_PROGRAM_ID),
      programId: env.BEAGLY_PROGRAM_ID ?? BEAGLY_PROGRAM_ADDRESS,
      practiceSetId: env.PRACTICE_SET_ID,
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
