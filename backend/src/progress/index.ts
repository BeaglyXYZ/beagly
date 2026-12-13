import { isAddress } from "@solana/kit";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { clientIp } from "../relay/index.ts";
import { createLimiter } from "../relay/limiter.ts";
import type { Progress } from "./service.ts";

export { createProgress, type Progress } from "./service.ts";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const boardQuery = z.object({
  period: z.enum(["day", "all"]).default("day"),
  mode: z.enum(["all", "quick", "royale"]).default("all"),
  day: z
    .string()
    .regex(DAY)
    .refine((d) => {
      const t = new Date(`${d}T00:00:00Z`);
      return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d && d >= "2026-01-01";
    })
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
});

const err = (c: Context, status: 400 | 429 | 500, code: string, message: string) =>
  c.json({ error: { code, message } }, status);

export function progressApi(progress: Progress, o: { perIpPerMinute?: number } = {}) {
  const app = new Hono();
  const limiter = createLimiter({ max: o.perIpPerMinute ?? 120, windowMs: 60_000 });
  const limited = (c: Context) => !limiter.take(clientIp(c));

  app.get("/v1/leaderboard", async (c) => {
    if (limited(c)) return err(c, 429, "rate_limited", "Too many requests. Slow down a little.");
    const q = boardQuery.safeParse(c.req.query());
    if (!q.success)
      return err(
        c,
        400,
        "bad_query",
        "Use period=day|all, mode=all|quick|royale, day=YYYY-MM-DD, limit=1..100.",
      );
    try {
      return c.json(await progress.leaderboard(q.data));
    } catch (e) {
      console.error(`leaderboard: ${(e as Error).message}`);
      return err(c, 500, "internal", "Something went wrong. Please try again.");
    }
  });

  app.get("/v1/players/:wallet/progress", async (c) => {
    if (limited(c)) return err(c, 429, "rate_limited", "Too many requests. Slow down a little.");
    const wallet = c.req.param("wallet");
    if (!isAddress(wallet)) return err(c, 400, "bad_wallet", "That is not a Solana address.");
    try {
      return c.json(await progress.progress(wallet));
    } catch (e) {
      console.error(`progress: ${(e as Error).message}`);
      return err(c, 500, "internal", "Something went wrong. Please try again.");
    }
  });

  return app;
}
