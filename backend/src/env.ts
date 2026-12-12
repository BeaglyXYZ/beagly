import { z } from "zod";

// Every secret is read here and nowhere else. Never log these values.
// BEAGLY_ENV_FILE points at an env file outside the checkout (e.g. a worktree using the main
// checkout's backend/.env); it is loaded before parsing.
if (process.env.BEAGLY_ENV_FILE) process.loadEnvFile(process.env.BEAGLY_ENV_FILE);

const schema = z.object({
  PORT: z.coerce.number().default(8787),
  COINGECKO_API_KEY: z.string().min(1, "COINGECKO_API_KEY is required (backend/.env)"),
  COINGECKO_BASE_URL: z.string().url().default("https://pro-api.coingecko.com/api/v3"),
  COINGECKO_WS_URL: z.string().url().default("wss://stream.coingecko.com/v1"),
  // Our own ceiling, below the plan's 500 RPM.
  COINGECKO_RPM: z.coerce.number().int().positive().max(500).default(400),
  DATABASE_URL: z.string().optional(),
  DATASET_SCHEMA: z.string().default("dataset"),
  GAME_SCHEMA: z.string().default("game"),
  PRACTICE_SET_ID: z.coerce.number().int().min(0).default(1),
  // Hard cap on CoinGecko calls recorded in <schema>.api_calls; the pipeline stops before it.
  DATA_MAX_CALLS: z.coerce.number().int().positive().default(20000),
  // 32-byte hex, HMAC key for per-leaf salts.
  SALT_MASTER_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "SALT_MASTER_KEY must be 32 bytes hex")
    .optional(),
  SOLANA_RPC_URL: z.string().url().default("https://api.devnet.solana.com"),
  BEAGLY_PROGRAM_ID: z.string().optional(),
  FRONTEND_ORIGIN: z.string().default("http://localhost:3000"),
  // Public https base URL of this API (Blink icons must be absolute). Defaults to the request origin.
  PUBLIC_API_URL: z.string().url().optional(),
});

export const env = schema.parse(process.env);
