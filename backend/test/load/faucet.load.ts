import { generateKeyPairSigner } from "@solana/kit";
import { bootstrap, startEnv, USDC } from "../../../contract/tests-e2e/harness.ts";
import { openDb } from "../../src/data/db.ts";
import { dropSchema } from "../../src/data/migrate.ts";
import { createFaucet, faucetApi } from "../../src/faucet/index.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { DB_URL, haveProgram, PROGRAM_SO } from "../integration/relay-env.ts";

const N = Number(process.env.FAUCET_LOAD_CLAIMS ?? 64);
const GS = "game_it_faucet_load";

if (!haveProgram) {
  console.log(`not run: no program binary at ${PROGRAM_SO}`);
  process.exit(0);
}
const env = await startEnv();
await bootstrap(env);
const gs = openDb(DB_URL, GS);
await dropSchema(gs, GS);
await migrateGame(gs, GS);
try {
  const app = faucetApi(
    createFaucet({
      rpc: env.rpc,
      faucet: env.authority,
      game: gs,
      amount: 100n * USDC,
      cooldownSecs: 86_400,
      ipMaxPerDay: 5,
      maxPerDay: 10_000,
      minLamports: 0n,
      devnetGenesis: await env.rpc.getGenesisHash().send(),
      log: () => {},
    }),
  );
  const wallets = await Promise.all(
    Array.from({ length: N }, async () => (await generateKeyPairSigner()).address),
  );
  const post = async (wallet: string, ip: string) => {
    const t = performance.now();
    const r = await app.request("/v1/faucet", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify({ wallet }),
    });
    return { status: r.status, ms: performance.now() - t };
  };
  const t0 = performance.now();
  const res = await Promise.all(
    wallets.flatMap((w, i) => [
      post(w, `10.1.${i >> 8}.${i & 255}`),
      post(w, `10.1.${i >> 8}.${i & 255}`),
    ]),
  );
  const wall = performance.now() - t0;
  const ms = res.map((r) => r.ms).sort((a, b) => a - b);
  const q = (x: number) => ms[Math.min(ms.length - 1, Math.floor(x * ms.length))]?.toFixed(0);
  const ok = res.filter((r) => r.status === 200).length;
  const [rows] = await gs`SELECT count(*)::int AS n FROM faucet_claims WHERE status = 'confirmed'`;
  console.log(
    `faucet: ${N} wallets x 2 parallel clicks, ${ok}/${2 * N} ok, confirmed claims ${rows?.n}, wall ${wall.toFixed(0)} ms, p50 ${q(0.5)} ms, p95 ${q(0.95)} ms`,
  );
  if (ok !== 2 * N || rows?.n !== N) process.exitCode = 1;
} finally {
  env.stop();
  await dropSchema(gs, GS);
  await gs.end();
}
