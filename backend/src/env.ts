import { z } from "zod";

// Every secret is read here and nowhere else. Never log these values.
const schema = z.object({
  PORT: z.coerce.number().default(8787),
  COINGECKO_API_KEY: z.string().min(1, "COINGECKO_API_KEY is required (backend/.env)"),
  COINGECKO_BASE_URL: z.string().url().default("https://pro-api.coingecko.com/api/v3"),
  DATABASE_URL: z.string().optional(),
  SOLANA_RPC_URL: z.string().url().default("https://api.devnet.solana.com"),
  BEAGLY_PROGRAM_ID: z.string().optional(),
  FRONTEND_ORIGIN: z.string().default("http://localhost:3000"),
});

export const env = schema.parse(process.env);
