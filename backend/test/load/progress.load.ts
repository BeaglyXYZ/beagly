import { getAddressDecoder } from "@solana/kit";
import { openDb } from "../../src/data/db.ts";
import { dropSchema } from "../../src/data/migrate.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { createProgress, progressApi } from "../../src/progress/index.ts";

const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const GS = "game_load_progress";
const WALLETS = Number(process.env.PROGRESS_LOAD_WALLETS ?? 2_000);
const PER = Number(process.env.PROGRESS_LOAD_PREDICTIONS ?? 20);
const N = Number(process.env.PROGRESS_LOAD_REQUESTS ?? 500);
const now = Math.floor(Date.now() / 1000);

const gs = openDb(url, GS);
await dropSchema(gs, GS);
await migrateGame(gs, GS);
const wallets = Array.from({ length: WALLETS }, (_, i) => {
  const b = new Uint8Array(32);
  new DataView(b.buffer).setUint32(0, i + 1);
  return getAddressDecoder().decode(b) as string;
});
const wallet = (i: number) => wallets[i % WALLETS] as string;
await gs`
  INSERT INTO players (wallet, player_account)
  SELECT w, 'P' || i FROM unnest(${wallets}::text[]) WITH ORDINALITY AS t(w, i)`;
await gs`
  INSERT INTO deals (deal_address, wallet, set_id, seq, stake)
  SELECT 'D' || (i - 1), w, 1, 0, 1000000 FROM unnest(${wallets}::text[]) WITH ORDINALITY AS t(w, i)`;
await gs`
  INSERT INTO predictions (mode, wallet, set_id, leaf_index, side, outcome, stake, payout,
    deal_address, tx, settled_at)
  SELECT 'quick', (${wallets}::text[])[w + 1], 1, w * ${PER} + k, 1,
    CASE WHEN (w + k) % 3 = 0 THEN 0 ELSE 1 END, 1000000,
    CASE WHEN (w + k) % 3 = 0 THEN 0 ELSE 1970000 END, 'D' || w, 'tx',
    ${now} - (k * 3600)
  FROM generate_series(0, ${WALLETS - 1}) w, generate_series(0, ${PER - 1}) k`;
const [{ n } = { n: 0 }] = await gs`SELECT count(*)::int AS n FROM predictions`;
console.log(`seeded ${WALLETS} wallets, ${n} predictions`);

const app = progressApi(createProgress({ game: gs }), { perIpPerMinute: 1_000_000 });
const stats = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const q = (p: number) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0);
  return `p50 ${q(0.5)} ms, p95 ${q(0.95)} ms, max ${q(1)} ms`;
};
async function burst(label: string, path: (i: number) => string) {
  const t0 = performance.now();
  const ms: number[] = [];
  const codes = await Promise.all(
    Array.from({ length: N }, async (_, i) => {
      const t = performance.now();
      const res = await app.request(path(i), { headers: { "x-forwarded-for": "100.91.0.1" } });
      await res.arrayBuffer();
      ms.push(performance.now() - t);
      return res.status;
    }),
  );
  const ok = codes.filter((c) => c === 200).length;
  console.log(`${label}: ${ok}/${N} in ${Math.round(performance.now() - t0)} ms (${stats(ms)})`);
}

await burst("leaderboard all-time (cold, then cached)", () => "/v1/leaderboard?period=all");
await burst("leaderboard today", () => "/v1/leaderboard?period=day");
await burst("progress, distinct wallets (uncached)", (i) => `/v1/players/${wallet(i)}/progress`);
await dropSchema(gs, GS);
await gs.end();
