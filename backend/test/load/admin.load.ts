import { getBase58Decoder, signBytes } from "@solana/kit";
import { bootstrap, startEnv, USDC } from "../../../contract/tests-e2e/harness.ts";
import { adminApi, createAdmin, createAdminAuth } from "../../src/admin/index.ts";
import { openDb } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { seedDataset } from "../integration/api-seed.ts";
import { DB_URL, haveProgram, PROGRAM_SO } from "../integration/relay-env.ts";

if (!haveProgram) throw new Error(`no program binary at ${PROGRAM_SO}`);
const N = Number(process.env.ADMIN_LOAD_READS ?? 200);
const DS = "dataset_load_admin";
const GS = "game_load_admin";
const ds = openDb(DB_URL, DS);
const gs = openDb(DB_URL, GS);
await dropSchema(ds, DS);
await dropSchema(gs, GS);
await migrate(ds, DS);
await migrateGame(gs, GS);
await seedDataset(ds, 24);
for (let i = 0; i < 500; i++)
  await gs`INSERT INTO players (wallet, player_account) VALUES (${`W${i}`.padEnd(44, "x")}, ${`P${i}`.padEnd(44, "x")})`;
const env = await startEnv();
const { admin } = await bootstrap(env, 100n * USDC);
const a = createAdmin({
  rpc: env.rpc,
  dataset: ds,
  game: gs,
  keys: { relayer: env.relayer.address },
});
const app = adminApi(
  a,
  createAdminAuth({ domain: "load.test", uri: "https://load.test", isAdmin: a.isAdmin }),
  {
    perIpPerMinute: 100_000,
  },
);

const call = async (
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  ip = "100.81.0.1",
) => {
  const res = await app.request(path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

const stats = (ms: number[]) => {
  const s = [...ms].sort((x, y) => x - y);
  const q = (p: number) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0);
  return `p50 ${q(0.5)} ms, p95 ${q(0.95)} ms, max ${q(1)} ms`;
};

async function burst(label: string, n: number, f: () => Promise<number>) {
  const t0 = performance.now();
  const ms: number[] = [];
  const codes = await Promise.all(
    Array.from({ length: n }, async () => {
      const t = performance.now();
      const c = await f();
      ms.push(performance.now() - t);
      return c;
    }),
  );
  const ok = codes.filter((c) => c === 200).length;
  console.log(`${label}: ${ok}/${n} in ${Math.round(performance.now() - t0)} ms (${stats(ms)})`);
}

let n = 0;
async function signIn() {
  const ip = `100.82.${n >> 8}.${n++ & 255}`;
  const c = await call(
    "POST",
    "/v1/admin/auth/challenge",
    { wallet: admin.address },
    undefined,
    ip,
  );
  const message = c.body.message as string;
  const signature = getBase58Decoder().decode(
    await signBytes(admin.keyPair.privateKey, new TextEncoder().encode(message)),
  );
  return call(
    "POST",
    "/v1/admin/auth/verify",
    { wallet: admin.address, message, signature },
    undefined,
    ip,
  );
}
await burst("sign in (challenge + verify), 5 at once", 5, async () => (await signIn()).status);
await burst("challenge flood, 1000 IPs", 1_000, async () => {
  const ip = `100.83.${n >> 8}.${n++ & 255}`;
  return (await call("POST", "/v1/admin/auth/challenge", { wallet: admin.address }, undefined, ip))
    .status;
});
await burst("sign in after the flood", 1, async () => (await signIn()).status);
const token = (await signIn()).body.token as string;

for (const path of [
  "/v1/admin/overview",
  "/v1/admin/sets",
  "/v1/admin/rooms",
  "/v1/admin/players?limit=200",
  "/v1/admin/log",
])
  await burst(path, N, async () => (await call("GET", path, undefined, token)).status);
await burst(
  "prepare set_pause",
  50,
  async () =>
    (await call("POST", "/v1/admin/actions/set_pause", { params: { paused: 0 } }, token)).status,
);
await burst("unauthenticated overview (refused)", N, async () =>
  (await call("GET", "/v1/admin/overview")).status === 401 ? 200 : 500,
);

env.stop();
await dropSchema(ds, DS);
await dropSchema(gs, GS);
await ds.end();
await gs.end();
