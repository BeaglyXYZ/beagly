import { BEAGLY_PROGRAM_ADDRESS } from "@beagly/client";
import { serve } from "@hono/node-server";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { dailySetError, dbDailySource } from "./actions/db-source.ts";
import { dailyActions } from "./actions/index.ts";
import { adminApi, createAdmin, createAdminAuth } from "./admin/index.ts";
import { cardApi, rpcChainReader } from "./api/index.ts";
import { cg } from "./coingecko/client.ts";
import { openDb } from "./data/db.ts";
import { env } from "./env.ts";
import { createFaucet, faucetApi } from "./faucet/index.ts";
import { bodyLimitJson } from "./http.ts";
import { createProgress, progressApi } from "./progress/index.ts";
import { createRelayer, relayApi } from "./relay/index.ts";
import { createRetryingRpc } from "./relay/rpc.ts";
import { createSweeper, sweeperApi } from "./relay/sweeper.ts";
import { createRooms, createRoomWorker, roomsApi } from "./rooms/index.ts";

if (env.DATABASE_URL && env.DAILY_SET_ID === undefined) {
  console.error("DAILY_SET_ID is required when DATABASE_URL is set (the Daily Challenge set id)");
  process.exit(1);
}
if (env.DAILY_SET_ID !== undefined && env.DAILY_SET_ID === env.PRACTICE_SET_ID) {
  console.error("DAILY_SET_ID must differ from PRACTICE_SET_ID");
  process.exit(1);
}

const app = new Hono();
const adminOrigin = env.ADMIN_ORIGIN ?? env.FRONTEND_ORIGIN;
app.use("/v1/*", cors({ origin: [env.FRONTEND_ORIGIN, adminOrigin] }));
app.use("/v1/*", bodyLimitJson);

const dataset = env.DATABASE_URL
  ? openDb(env.DATASET_DATABASE_URL ?? env.DATABASE_URL, env.DATASET_SCHEMA, { readOnly: true })
  : null;

if (dataset && env.DAILY_SET_ID !== undefined) {
  const error = await dailySetError(dataset, env.DAILY_SET_ID);
  if (error) {
    console.error(error);
    process.exit(1);
  }
}

app.get("/health", (c) => c.json({ ok: true }));

// Polling reads (sweeper scan, room worker reads) go to SOLANA_SCAN_RPC_URL with one retry, so a
// 429 reaches their backoff fast; sends and confirms keep SOLANA_RPC_URL.
const scanRpc = createRetryingRpc(env.SOLANA_SCAN_RPC_URL, 2);

// Daily Challenge Blink (Solana Actions): /actions.json and /api/actions/*, own CORS.
app.route(
  "/",
  dailyActions({
    rpcUrl: env.SOLANA_SCAN_RPC_URL,
    programId: env.BEAGLY_PROGRAM_ID,
    publicUrl: env.PUBLIC_API_URL,
    appUrl: env.FRONTEND_ORIGIN,
    // The published Practice set DAILY_SET_ID, read-only. Without DATABASE_URL: "no challenge today".
    ...(dataset ? { source: dbDailySource(dataset, env.DAILY_SET_ID as number) } : {}),
    // The relayer pays the pick fee, so players with 0 SOL can pick.
    ...(env.RELAYER_SECRET_KEY
      ? {
          sponsor: {
            signer: await createKeyPairSignerFromBytes(env.RELAYER_SECRET_KEY),
            maxPerDay: env.DAILY_SPONSORED_MAX_PER_DAY,
            proxyHops: env.TRUSTED_PROXY_HOPS,
          },
        }
      : {}),
  }),
);

if (env.DATABASE_URL && dataset)
  app.route(
    "/",
    cardApi({
      dataset,
      game: openDb(env.DATABASE_URL, env.GAME_SCHEMA, { readOnly: true }),
      chain: rpcChainReader(env.SOLANA_SCAN_RPC_URL, env.BEAGLY_PROGRAM_ID),
      programId: env.BEAGLY_PROGRAM_ID ?? BEAGLY_PROGRAM_ADDRESS,
      practiceSetId: env.PRACTICE_SET_ID,
      proxyHops: env.TRUSTED_PROXY_HOPS,
      dailySetId: env.DAILY_SET_ID as number,
      chainReadsPerIpPerMinute: env.CHAIN_READS_PER_IP_PER_MINUTE,
    }),
  );

if (env.DATABASE_URL && dataset && env.RELAYER_SECRET_KEY) {
  if ((env.BEAGLY_PROGRAM_ID ?? BEAGLY_PROGRAM_ADDRESS) !== BEAGLY_PROGRAM_ADDRESS)
    throw new Error("the relayer only serves the program in @beagly/client");
  const rpc = createRetryingRpc(env.SOLANA_RPC_URL);
  const relayer = createRelayer({
    rpc,
    relayer: await createKeyPairSignerFromBytes(env.RELAYER_SECRET_KEY),
    dataset,
    game: openDb(env.DATABASE_URL, env.GAME_SCHEMA),
    limits: {
      perMinute: env.RELAY_PER_MINUTE,
      perIpPerMinute: env.RELAY_PER_IP_PER_MINUTE,
      maxOpenDeals: env.RELAY_MAX_OPEN_DEALS,
      maxSkippedPerHour: env.RELAY_MAX_SKIPPED_PER_HOUR,
      minRelayerLamports: BigInt(Math.round(env.RELAYER_MIN_SOL * 1e9)),
      depositIpMaxPerDay: env.RELAY_DEPOSIT_IP_MAX_PER_DAY,
      depositWalletMaxPerDay: env.RELAY_DEPOSIT_WALLET_MAX_PER_DAY,
      depositMaxCreationsPerDay: env.RELAY_DEPOSIT_MAX_PER_DAY,
      depositMaxTopUpsPerDay: env.RELAY_DEPOSIT_MAX_TOPUPS_PER_DAY,
      depositMaxPriorityLamports: BigInt(env.RELAY_DEPOSIT_MAX_PRIORITY_LAMPORTS),
      sessionWalletMaxPerDay: env.RELAY_SESSION_WALLET_MAX_PER_DAY,
      sessionIpMaxPerDay: env.RELAY_SESSION_IP_MAX_PER_DAY,
      sessionMaxPerDay: env.RELAY_SESSION_MAX_PER_DAY,
      withdrawWalletMaxPerDay: env.RELAY_WITHDRAW_WALLET_MAX_PER_DAY,
      withdrawIpMaxPerDay: env.RELAY_WITHDRAW_IP_MAX_PER_DAY,
      withdrawMaxPerDay: env.RELAY_WITHDRAW_MAX_PER_DAY,
    },
  });
  app.route("/", relayApi(relayer, { proxyHops: env.TRUSTED_PROXY_HOPS }));
  // Settles every Quick prediction on chain, relayed or not, before quick_claim_timeout can pay
  // it. In this process so it shares the relayer's per-card locks (no double settle fees).
  if (env.SWEEPER) {
    const sweeper = createSweeper({
      rpc: scanRpc,
      relayer,
      intervalMs: env.SWEEPER_INTERVAL_MS,
    });
    app.route("/", sweeperApi(sweeper, env.SWEEPER_INTERVAL_MS));
    sweeper.start();
  }
  if (!env.ROOM_CODE_SECRET)
    throw new Error("rooms need ROOM_CODE_SECRET (32 bytes hex) next to RELAYER_SECRET_KEY");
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
        codeSecret: env.ROOM_CODE_SECRET,
        reviewSecs: env.ROOM_REVIEW_SECS,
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
      rpc: scanRpc,
      sendRpc: roomsRpc,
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
      urgentTickMs: env.ROOMS_URGENT_TICK_MS,
      reviewSecs: env.ROOM_REVIEW_SECS,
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
      { proxyHops: env.TRUSTED_PROXY_HOPS },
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
if (env.DATABASE_URL)
  app.route(
    "/",
    progressApi(
      createProgress({ game: openDb(env.DATABASE_URL, env.GAME_SCHEMA, { readOnly: true }) }),
    ),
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

serve({ fetch: app.fetch, port: env.PORT, hostname: env.HOST }, (info) => {
  console.log(`beagly backend on http://${env.HOST}:${info.port}`);
});
