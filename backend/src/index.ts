import { BEAGLY_PROGRAM_ADDRESS } from "@beagly/client";
import { serve } from "@hono/node-server";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { dbDailySource } from "./actions/db-source.ts";
import { dailyActions } from "./actions/index.ts";
import { adminApi, createAdmin, createAdminAuth } from "./admin/index.ts";
import { cardApi, rpcChainReader } from "./api/index.ts";
import { cg } from "./coingecko/client.ts";
import { openDb } from "./data/db.ts";
import { env } from "./env.ts";
import { createFaucet, faucetApi } from "./faucet/index.ts";
import { createRelayer, relayApi } from "./relay/index.ts";
import { createRetryingRpc } from "./relay/rpc.ts";
import { createRooms, createRoomWorker, roomsApi } from "./rooms/index.ts";

const app = new Hono();
const adminOrigin = env.ADMIN_ORIGIN ?? env.FRONTEND_ORIGIN;
app.use("/v1/*", cors({ origin: [env.FRONTEND_ORIGIN, adminOrigin] }));

const dataset = env.DATABASE_URL
  ? openDb(env.DATASET_DATABASE_URL ?? env.DATABASE_URL, env.DATASET_SCHEMA, { readOnly: true })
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

if (env.DATABASE_URL && dataset && env.RELAYER_SECRET_KEY) {
  if ((env.BEAGLY_PROGRAM_ID ?? BEAGLY_PROGRAM_ADDRESS) !== BEAGLY_PROGRAM_ADDRESS)
    throw new Error("the relayer only serves the program in @beagly/client");
  app.route(
    "/",
    relayApi(
      createRelayer({
        rpc: createRetryingRpc(env.SOLANA_RPC_URL),
        relayer: await createKeyPairSignerFromBytes(env.RELAYER_SECRET_KEY),
        dataset,
        game: openDb(env.DATABASE_URL, env.GAME_SCHEMA),
        limits: {
          perMinute: env.RELAY_PER_MINUTE,
          perIpPerMinute: env.RELAY_PER_IP_PER_MINUTE,
          maxOpenDeals: env.RELAY_MAX_OPEN_DEALS,
          maxSkippedPerHour: env.RELAY_MAX_SKIPPED_PER_HOUR,
          minRelayerLamports: BigInt(Math.round(env.RELAYER_MIN_SOL * 1e9)),
        },
      }),
    ),
  );
  const roomsRpc = createRetryingRpc(env.SOLANA_RPC_URL);
  const relayerKey = await createKeyPairSignerFromBytes(env.RELAYER_SECRET_KEY);
  const roomsGame = openDb(env.DATABASE_URL, env.GAME_SCHEMA);
  app.route(
    "/",
    roomsApi(
      createRooms({
        rpc: roomsRpc,
        relayer: relayerKey,
        dataset,
        game: roomsGame,
        limits: {
          perMinute: env.RELAY_PER_MINUTE,
          perIpPerMinute: env.RELAY_PER_IP_PER_MINUTE,
          minRelayerLamports: BigInt(Math.round(env.RELAYER_MIN_SOL * 1e9)),
          privateMaxLeadSecs: env.ROOMS_PRIVATE_MAX_LEAD_MINUTES * 60,
          privateMaxOpen: env.ROOMS_PRIVATE_MAX_OPEN,
        },
      }),
    ),
  );
  if (env.ROOMS_WORKER === "on")
    createRoomWorker({
      rpc: roomsRpc,
      relayer: relayerKey,
      ...(env.SCHEDULER_SECRET_KEY
        ? { scheduler: await createKeyPairSignerFromBytes(env.SCHEDULER_SECRET_KEY) }
        : {}),
      dataset,
      game: roomsGame,
      schedule: {
        everySecs: env.ROOMS_SCHEDULE_MINUTES * 60,
        entries: env.ROOMS_SCHEDULE_ENTRIES,
      },
      tickMs: env.ROOMS_TICK_MS,
    }).start();
}

if (env.DATABASE_URL && env.FAUCET_SECRET_KEY)
  app.route(
    "/",
    faucetApi(
      createFaucet({
        rpc: createRetryingRpc(env.SOLANA_RPC_URL),
        faucet: await createKeyPairSignerFromBytes(env.FAUCET_SECRET_KEY),
        game: openDb(env.DATABASE_URL, env.GAME_SCHEMA),
        amount: BigInt(Math.round(env.FAUCET_AMOUNT * 1e6)),
        cooldownSecs: Math.round(env.FAUCET_COOLDOWN_HOURS * 3600),
        ipMaxPerDay: env.FAUCET_IP_MAX_PER_DAY,
        maxPerDay: env.FAUCET_MAX_PER_DAY,
        minLamports: BigInt(Math.round(env.FAUCET_MIN_SOL * 1e9)),
      }),
    ),
  );

if (env.DATABASE_URL && dataset) {
  const keyOf = async (k?: Uint8Array) =>
    k ? (await createKeyPairSignerFromBytes(k)).address : undefined;
  const admin = createAdmin({
    rpc: createRetryingRpc(env.SOLANA_RPC_URL),
    dataset,
    game: openDb(env.DATABASE_URL, env.GAME_SCHEMA),
    keys: {
      relayer: await keyOf(env.RELAYER_SECRET_KEY),
      faucet: await keyOf(env.FAUCET_SECRET_KEY),
      scheduler: await keyOf(env.SCHEDULER_SECRET_KEY),
    },
  });
  app.route(
    "/",
    adminApi(
      admin,
      createAdminAuth({
        domain: new URL(adminOrigin).host,
        uri: adminOrigin,
        isAdmin: admin.isAdmin,
      }),
    ),
  );
}

// Liveness of the upstream, without exposing anything about the key.
app.get("/v1/health/coingecko", async (c) => {
  try {
    await cg<{ gecko_says: string }>("/ping");
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false }, 502);
  }
});

serve({ fetch: app.fetch, port: env.PORT, hostname: env.HOST }, (info) => {
  console.log(`beagly backend on http://${env.HOST}:${info.port}`);
});
