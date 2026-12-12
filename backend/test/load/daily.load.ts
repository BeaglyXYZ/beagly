// Load test of the Daily Challenge Blink over real HTTP: GET /api/actions/daily and the pick POST,
// with the dataset read-only from DATABASE_URL and the CardSet + blockhash from SOLANA_RPC_URL
// (devnet), as src/index.ts mounts it. Nothing is signed or sent.
//   pnpm --filter @beagly/backend load:daily   (DAILY_LOAD_SECS, DAILY_LOAD_CONCURRENCY)
import { serve } from "@hono/node-server";
import { dbDailySource } from "../../src/actions/db-source.ts";
import { rpcBlockhash, rpcCardSetReader } from "../../src/actions/onchain.ts";
import { actionsApp } from "../../src/actions/routes.ts";
import { challengeStart, dayStart } from "../../src/actions/source.ts";
import { openDb } from "../../src/data/db.ts";

const SECS = Number(process.env.DAILY_LOAD_SECS ?? 30);
const CONC = Number(process.env.DAILY_LOAD_CONCURRENCY ?? 32);
const PLAYER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const { DATABASE_URL, DAILY_SET_ID } = process.env;
if (!DATABASE_URL || !DAILY_SET_ID) {
  console.log("not run: DATABASE_URL or DAILY_SET_ID is not set");
  process.exit(0);
}
const sql = openDb(DATABASE_URL, process.env.DATASET_SCHEMA ?? "dataset", { readOnly: true });
const rpcUrl = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const source = dbDailySource(sql, Number(DAILY_SET_ID));
const onchain = rpcCardSetReader(rpcUrl, process.env.BEAGLY_PROGRAM_ID);
// Before the first challenge day, run at noon UTC of day 1 so the card path is measured.
const set = await source.set();
const oc = set && (await onchain.cardSet(set.setId));
const first =
  set && oc ? (dayStart(challengeStart({ ...set, publishedAt: oc.publishedAt })) ?? 0) : 0;
const shift = Math.max(0, first + 43_200_000 - Date.now());
if (shift) console.log(`clock shifted to ${new Date(Date.now() + shift).toISOString()} (day 1)`);
const app = actionsApp({
  source,
  onchain,
  blockhash: rpcBlockhash(rpcUrl),
  publicUrl: "https://api.beagly.test",
  appUrl: "https://app.beagly.test",
  now: () => Date.now() + shift,
});
const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
await new Promise((r) => server.once("listening", r));
const port = (server.address() as { port: number }).port;
const base = `http://127.0.0.1:${port}`;

async function run(name: string, send: () => Promise<Response>) {
  const lat: number[] = [];
  const codes = new Map<number, number>();
  let errors = 0;
  const end = performance.now() + SECS * 1000;
  await Promise.all(
    Array.from({ length: CONC }, async () => {
      while (performance.now() < end) {
        const t = performance.now();
        try {
          const res = await send();
          await res.arrayBuffer();
          codes.set(res.status, (codes.get(res.status) ?? 0) + 1);
          if (res.status !== 200) errors++;
        } catch {
          errors++;
        }
        lat.push(performance.now() - t);
      }
    }),
  );
  lat.sort((a, b) => a - b);
  const q = (p: number) =>
    (lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] ?? 0).toFixed(1);
  console.log(
    `${name}: ${lat.length} req in ${SECS} s, ${(lat.length / SECS).toFixed(0)} rps, ` +
      `p50 ${q(0.5)} ms, p95 ${q(0.95)} ms, p99 ${q(0.99)} ms, non-200 ${errors}, ` +
      `status ${JSON.stringify(Object.fromEntries(codes))}`,
  );
}

try {
  const get = await (await fetch(`${base}/api/actions/daily`)).json();
  const href = (get as { links?: { actions: { href: string }[] } }).links?.actions[0]?.href;
  console.log(`GET title: ${(get as { title: string }).title}; first button ${href ?? "none"}`);
  await run("GET /api/actions/daily", () => fetch(`${base}/api/actions/daily`));
  if (href)
    await run("POST pick", () =>
      fetch(`${base}${href}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: PLAYER }),
      }),
    );
  else console.log("POST pick: not run, no open challenge today");
} finally {
  server.close();
  await sql.end();
}
