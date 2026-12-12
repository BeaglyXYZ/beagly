import { fetchQuickDeal } from "@beagly/client";
import type { RelayDealResponse, RelayPredictResponse } from "@beagly/shared";
import {
  dealTx,
  haveProgram,
  PROGRAM_SO,
  player,
  post,
  predictTx,
  startRelayEnv,
} from "../integration/relay-env.ts";

const N = Number(process.env.RELAY_LOAD_PLAYERS ?? 32);

const stats = (ms: number[]) => {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]?.toFixed(0);
  return `p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${s[s.length - 1]?.toFixed(0)} ms`;
};

async function timed<T>(f: () => Promise<{ status: number; body: T }>) {
  const t = performance.now();
  const r = await f();
  return { ...r, ms: performance.now() - t };
}

if (!haveProgram) {
  console.log(`not run: no program binary at ${PROGRAM_SO}`);
  process.exit(0);
}
const r = await startRelayEnv("relay_load", {
  pools: N * 2 + 8,
  quickSize: N + 4,
  limits: { perMinute: 1000 },
});
try {
  const players = [];
  for (let i = 0; i < N; i++) players.push(await player(r));
  const dealWires = await Promise.all(players.map((p) => dealTx(r, p, 1)));
  let t = performance.now();
  const deals = await Promise.all(
    dealWires.map((d) => timed(() => post<RelayDealResponse>(r, "/v1/relay/quick/deal", d.wire))),
  );
  const dealWall = performance.now() - t;
  const dealOk = deals.filter((d) => d.status === 200);
  console.log(
    `deal: ${N} parallel, ${dealOk.length} ok, wall ${dealWall.toFixed(0)} ms, ${stats(deals.map((d) => d.ms))}`,
  );
  for (const d of deals)
    if (d.status !== 200) console.log(`  deal failed: ${JSON.stringify(d.body)}`);

  const wires = await Promise.all(
    players.map((p, i) =>
      predictTx(r, p, (deals[i] as { body: RelayDealResponse }).body.deal as never, 0, i % 2),
    ),
  );
  t = performance.now();
  const preds = await Promise.all(
    wires.map((w) => timed(() => post<RelayPredictResponse>(r, "/v1/relay/quick", w))),
  );
  const predWall = performance.now() - t;
  const ok = preds.filter((p) => p.status === 200);
  console.log(
    `predict+settle: ${N} parallel swipes, ${ok.length} ok, wall ${predWall.toFixed(0)} ms, ${stats(preds.map((p) => p.ms))}`,
  );
  for (const p of preds)
    if (p.status !== 200) console.log(`  predict failed: ${JSON.stringify(p.body)}`);
  let settled = 0;
  for (const d of dealOk) {
    const q = (await fetchQuickDeal(r.env.rpc, d.body.deal as never, { commitment: "confirmed" }))
      .data;
    settled += q.settledMask & 1;
  }
  const [rows] = await r.gs`SELECT count(*)::int AS n FROM predictions`;
  const [rev] = await r.gs`SELECT count(*)::int AS n FROM revealed_leaves`;
  console.log(
    `onchain settled ${settled}/${N}, predictions rows ${rows?.n}, revealed_leaves rows ${rev?.n}`,
  );
  if (ok.length !== N || settled !== N || rows?.n !== N) process.exitCode = 1;
} finally {
  await r.close();
}
