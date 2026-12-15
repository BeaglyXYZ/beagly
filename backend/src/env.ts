import { z } from "zod";

// Every secret is read here and nowhere else. Never log these values.
// BEAGLY_ENV_FILE points at an env file outside the checkout (e.g. a worktree using the main
// checkout's backend/.env); it is loaded before parsing.
if (process.env.BEAGLY_ENV_FILE) process.loadEnvFile(process.env.BEAGLY_ENV_FILE);

const keypairBytes = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (!v) return undefined;
    try {
      const a = JSON.parse(v);
      if (
        Array.isArray(a) &&
        a.length === 64 &&
        a.every((b) => Number.isInteger(b) && b >= 0 && b < 256)
      )
        return new Uint8Array(a);
    } catch {}
    ctx.addIssue({ code: "custom", message: "must be a JSON array of 64 bytes (value not shown)" });
    return z.NEVER;
  });

const schema = z.object({
  PORT: z.coerce.number().default(8787),
  HOST: z.string().default("127.0.0.1"),
  COINGECKO_API_KEY: z.string().min(1, "COINGECKO_API_KEY is required (backend/.env)"),
  COINGECKO_BASE_URL: z.string().url().default("https://pro-api.coingecko.com/api/v3"),
  COINGECKO_WS_URL: z.string().url().default("wss://stream.coingecko.com/v1"),
  // Our own ceiling, below the plan's 500 RPM.
  COINGECKO_RPM: z.coerce.number().int().positive().max(500).default(400),
  DATABASE_URL: z.string().optional(),
  // Optional: read the dataset from another database (e.g. a dev box over an SSH tunnel to the server).
  DATASET_DATABASE_URL: z.string().optional(),
  DATASET_SCHEMA: z.string().default("dataset"),
  GAME_SCHEMA: z.string().default("game"),
  PRACTICE_SET_ID: z.coerce.number().int().min(0).default(1),
  DAILY_SET_ID: z.coerce.number().int().min(0).optional(),
  CHAIN_READS_PER_IP_PER_MINUTE: z.coerce.number().int().positive().default(300),
  // Hard cap on CoinGecko calls recorded in <schema>.api_calls; the pipeline stops before it.
  DATA_MAX_CALLS: z.coerce.number().int().positive().default(20000),
  // 32-byte hex, HMAC key for per-leaf salts.
  SALT_MASTER_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "SALT_MASTER_KEY must be 32 bytes hex")
    .optional(),
  // Sends and confirms transactions (relayer, faucet, rooms).
  SOLANA_RPC_URL: z.string().url().default("https://api.devnet.solana.com"),
  // Reads that poll or fan out (sweeper scan, room worker reads, card and chain read routes), so
  // they can use another endpoint and never starve the senders. Defaults to SOLANA_RPC_URL.
  SOLANA_SCAN_RPC_URL: z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional()),
  BEAGLY_PROGRAM_ID: z.string().optional(),
  FRONTEND_ORIGIN: z.string().default("http://localhost:3000"),
  ADMIN_ORIGIN: z.string().url().optional(),
  // Public https base URL of this API (Blink icons must be absolute). Defaults to the request origin.
  PUBLIC_API_URL: z.string().url().optional(),
  // Trusted reverse proxies in front of the app, each appending one X-Forwarded-For entry.
  // 1 = Caddy on this host with the app bound to 127.0.0.1; 0 = no proxy (XFF ignored).
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(4).default(1),
  RELAYER_SECRET_KEY: keypairBytes,
  RELAY_PER_MINUTE: z.coerce.number().int().positive().default(30),
  RELAY_PER_IP_PER_MINUTE: z.coerce.number().int().positive().default(120),
  RELAY_MAX_OPEN_DEALS: z.coerce.number().int().positive().default(2),
  RELAY_MAX_SKIPPED_PER_HOUR: z.coerce.number().int().positive().default(10),
  RELAY_DEPOSIT_IP_MAX_PER_DAY: z.coerce.number().int().positive().default(10),
  RELAY_DEPOSIT_WALLET_MAX_PER_DAY: z.coerce.number().int().positive().default(3),
  RELAY_DEPOSIT_MAX_PER_DAY: z.coerce.number().int().positive().default(300),
  RELAY_DEPOSIT_MAX_TOPUPS_PER_DAY: z.coerce.number().int().positive().default(1000),
  RELAY_DEPOSIT_MAX_PRIORITY_LAMPORTS: z.coerce.number().int().positive().default(200_000),
  RELAY_SESSION_WALLET_MAX_PER_DAY: z.coerce.number().int().positive().default(3),
  RELAY_SESSION_IP_MAX_PER_DAY: z.coerce.number().int().positive().default(10),
  RELAY_SESSION_MAX_PER_DAY: z.coerce.number().int().positive().default(1000),
  RELAY_WITHDRAW_WALLET_MAX_PER_DAY: z.coerce.number().int().positive().default(3),
  RELAY_WITHDRAW_IP_MAX_PER_DAY: z.coerce.number().int().positive().default(10),
  RELAY_WITHDRAW_MAX_PER_DAY: z.coerce.number().int().positive().default(1000),
  RELAYER_MIN_SOL: z.coerce.number().nonnegative().default(0.05),
  // Daily Challenge picks paid by the relayer, all wallets, per UTC day.
  DAILY_SPONSORED_MAX_PER_DAY: z.coerce.number().int().positive().default(1000),
  // Settle sweeper (runs with the relayer): 1 = on (default), 0 = off.
  SWEEPER: z
    .enum(["0", "1"])
    .default("1")
    .transform((v) => v === "1"),
  SWEEPER_INTERVAL_MS: z.coerce.number().int().min(1000).max(60_000).default(5000),
  FAUCET_SECRET_KEY: keypairBytes,
  FAUCET_AMOUNT: z.coerce.number().positive().max(1000).default(100),
  FAUCET_COOLDOWN_HOURS: z.coerce.number().positive().default(24),
  FAUCET_IP_MAX_PER_DAY: z.coerce.number().int().positive().default(5),
  FAUCET_MAX_PER_DAY: z.coerce.number().int().positive().default(300),
  FAUCET_MIN_SOL: z.coerce.number().nonnegative().default(0.1),
  SCHEDULER_SECRET_KEY: keypairBytes,
  ROOM_CODE_SECRET: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "ROOM_CODE_SECRET must be 32 bytes hex")
    .transform((v) => new Uint8Array(Buffer.from(v, "hex")))
    .optional(),
  ROOMS_WORKER: z.enum(["on", "off"]).default("on"),
  // Idle tick; ROOMS_URGENT_TICK_MS applies while a room is live or within 15 s of its start.
  ROOMS_TICK_MS: z.coerce.number().int().min(200).default(5000),
  ROOMS_URGENT_TICK_MS: z.coerce.number().int().min(200).max(3000).default(1000),
  // Pause after a settled round before the next draw, so players can read the result. Max 30: the
  // draw reads seed_slot from SlotHashes (512 slots, ~3 min), and stuck_timeout_secs >= round + 60.
  ROOM_REVIEW_SECS: z.coerce.number().int().min(0).max(30).default(10),
  ROOMS_SCHEDULE_MINUTES: z.coerce.number().int().positive().default(10),
  ROOMS_SCHEDULE_ENTRIES: z
    .string()
    .default("1")
    .transform((v) => v.split(",").map((x) => BigInt(Math.round(Number(x) * 1e6)))),
  ROOMS_PRIVATE_MAX_LEAD_MINUTES: z.coerce.number().int().positive().default(60),
  ROOMS_PRIVATE_MAX_OPEN: z.coerce.number().int().positive().default(50),
});

export const env = schema
  .superRefine((e, ctx) => {
    if (process.env.NODE_ENV === "production" && !e.PUBLIC_API_URL)
      ctx.addIssue({
        code: "custom",
        path: ["PUBLIC_API_URL"],
        message: "PUBLIC_API_URL is required when NODE_ENV=production",
      });
  })
  .transform((e) => ({ ...e, SOLANA_SCAN_RPC_URL: e.SOLANA_SCAN_RPC_URL ?? e.SOLANA_RPC_URL }))
  .parse(process.env);
