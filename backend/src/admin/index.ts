import type { Address } from "@solana/kit";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { clientIp } from "../relay/index.ts";
import { createLimiter } from "../relay/limiter.ts";
import { type AdminAuth, AdminAuthError } from "./auth.ts";
import { type Admin, AdminError } from "./service.ts";

export { createAdminAuth } from "./auth.ts";
export { createAdmin } from "./service.ts";

const fail = (c: Context, e: unknown) => {
  if (e instanceof AdminError || e instanceof AdminAuthError)
    return c.json({ error: { code: e.code, message: e.message.replace(/^\w+: /, "") } }, e.status);
  console.error(`admin: ${(e as Error).message}`);
  return c.json(
    { error: { code: "internal", message: "Something went wrong. Please try again." } },
    500,
  );
};

const challengeBody = z.object({ wallet: z.string().max(64) });
const verifyBody = z.object({
  wallet: z.string().max(64),
  message: z.string().max(2_000),
  signature: z.string().max(128),
});
const prepareBody = z.object({ params: z.unknown() });
const confirmBody = z.object({ signature: z.string().max(128) });
const int = (min: number, max: number, dflt: number) =>
  z.coerce.number().int().min(min).max(max).default(dflt);
const playersQuery = z.object({ limit: int(1, 200, 50), offset: int(0, 1_000_000, 0) });
const logQuery = z.object({ limit: int(1, 500, 100) });
const badQuery = (c: Context) =>
  c.json(
    { error: { code: "bad_query", message: "limit and offset must be whole numbers in range." } },
    400,
  );
const bearer = (c: Context) =>
  /^Bearer ([0-9a-f]{64})$/.exec(c.req.header("authorization") ?? "")?.[1];

type Env = { Variables: { admin: Address } };

export function adminApi(admin: Admin, auth: AdminAuth, o: { perIpPerMinute?: number } = {}) {
  const app = new Hono<Env>();
  const limiter = createLimiter({ max: o.perIpPerMinute ?? 30, windowMs: 60_000 });

  app.use("/v1/admin/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (c.req.path.startsWith("/v1/admin/auth/")) {
      if (!limiter.take(clientIp(c)))
        return c.json(
          { error: { code: "rate_limited", message: "Too many sign-in attempts. Try later." } },
          429,
        );
      return next();
    }
    const token = bearer(c);
    const wallet = token ? await auth.session(token).catch(() => null) : null;
    if (!wallet)
      return c.json({ error: { code: "unauthorized", message: "Sign in as an admin." } }, 401);
    c.set("admin", wallet);
    return next();
  });

  app.post("/v1/admin/auth/challenge", async (c) => {
    const p = challengeBody.safeParse(await c.req.json().catch(() => null));
    if (!p.success)
      return c.json({ error: { code: "bad_wallet", message: "Send { wallet }." } }, 400);
    try {
      return c.json(await auth.challenge(p.data.wallet, clientIp(c)));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/v1/admin/auth/verify", async (c) => {
    const p = verifyBody.safeParse(await c.req.json().catch(() => null));
    if (!p.success)
      return c.json(
        { error: { code: "bad_challenge", message: "Send { wallet, message, signature }." } },
        400,
      );
    try {
      return c.json(await auth.verify(p.data.wallet, p.data.message, p.data.signature));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/v1/admin/auth/logout", async (c) => {
    const token = bearer(c);
    if (!token || !(await auth.logout(token)))
      return c.json({ error: { code: "unauthorized", message: "Sign in as an admin." } }, 401);
    return c.json({ ok: true });
  });

  const read = (path: string, f: (c: Context<Env>) => Promise<unknown>) =>
    app.get(path, async (c) => {
      try {
        return c.json((await f(c)) as object);
      } catch (e) {
        return fail(c, e);
      }
    });

  read("/v1/admin/me", async (c) => ({ wallet: c.get("admin") }));
  read("/v1/admin/overview", () => admin.overview());
  read("/v1/admin/rooms", async () => ({ rooms: await admin.rooms() }));
  read("/v1/admin/sets", async () => ({ sets: await admin.sets() }));
  app.get("/v1/admin/players", async (c) => {
    const q = playersQuery.safeParse(c.req.query());
    if (!q.success) return badQuery(c);
    try {
      return c.json(await admin.players(q.data.limit, q.data.offset));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.get("/v1/admin/log", async (c) => {
    const q = logQuery.safeParse(c.req.query());
    if (!q.success) return badQuery(c);
    try {
      return c.json({ entries: await admin.log(q.data.limit) });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/v1/admin/actions/:action", async (c) => {
    const p = prepareBody.safeParse(await c.req.json().catch(() => null));
    if (!p.success)
      return c.json({ error: { code: "bad_params", message: "Send { params }." } }, 400);
    try {
      return c.json(await admin.prepare(c.get("admin"), c.req.param("action"), p.data.params));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/v1/admin/actions/:id/confirm", async (c) => {
    const id = Number(c.req.param("id"));
    const p = confirmBody.safeParse(await c.req.json().catch(() => null));
    if (!Number.isSafeInteger(id) || !p.success)
      return c.json({ error: { code: "bad_signature", message: "Send { signature }." } }, 400);
    try {
      return c.json(await admin.confirm(c.get("admin"), id, p.data.signature));
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
