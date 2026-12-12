import { createHash } from "node:crypto";
import { getAddressDecoder } from "@solana/kit";
import { buildCards } from "../../src/data/build.ts";
import type { Sql } from "../../src/data/db.ts";
import { createCardSet } from "../../src/data/sets.ts";

const H = 3600;
const T_BASE = 1_760_000_400;

const addr = (prefix: string, i: number): string =>
  getAddressDecoder().decode(createHash("sha256").update(`${prefix}:${i}`).digest());

export interface SeedPool {
  pool: string;
  mint: string;
  symbol: string;
  name: string;
  t0: number;
  rug: boolean;
  coinId: string | null;
}

function candles(
  t0: number,
  rug: boolean,
  seed: number,
): [number, number, number, number, number, number][] {
  const out: [number, number, number, number, number, number][] = [];
  let p = 0.001 * (1 + seed / 10);
  for (let h = 0; h < 31 * 24; h++) {
    const ts = t0 + h * H;
    const day1 = h < 24;
    if (!day1 && rug && h > 48) {
      if (h < 60) p *= 0.6;
      out.push([ts, p, p, p, p, h < 60 ? 50 : 0]);
      continue;
    }
    const drift = day1 ? 1 + ((h % 5) - 2) / 50 : 1 + ((h % 7) - 3) / 200;
    const o = p;
    p *= drift;
    out.push([
      ts,
      o,
      Math.max(o, p) * 1.01,
      Math.min(o, p) * 0.99,
      p,
      day1 ? 1500 + seed * 10 : 800,
    ]);
  }
  return out;
}

export async function seedDataset(sql: Sql, n = 24): Promise<SeedPool[]> {
  const pools: SeedPool[] = [];
  const fetchedAt = new Date((T_BASE + 40 * 86400) * 1000);
  for (let i = 0; i < n; i++) {
    const t0 = T_BASE + i * 7 * H;
    const p: SeedPool = {
      pool: addr("Poo1", i),
      mint: addr("Mint", i),
      symbol: `ZQX${i}`,
      name: `ZQX${i} / SOL`,
      t0,
      rug: i % 2 === 0,
      coinId: i === 1 ? "zqx-coin" : null,
    };
    pools.push(p);
    const ohlcvPath = `/onchain/networks/solana/pools/${p.pool}/ohlcv/hour?before_timestamp=${t0 + 31 * 86400}&limit=1000`;
    await sql`
      INSERT INTO pools (pool_address, dex, base_token, quote_token, pool_name, base_symbol,
        quote_symbol, base_coingecko_coin_id, pool_created_at, launch_week, discovery_window_start,
        now_snapshot, source_endpoint, fetched_at)
      VALUES (${p.pool}, 'pumpswap', ${p.mint}, 'So11111111111111111111111111111111111111112',
        ${p.name}, ${p.symbol}, 'SOL', ${p.coinId}, to_timestamp(${t0}),
        date_trunc('week', to_timestamp(${t0}))::date, to_timestamp(${t0}),
        ${sql.json({ reserve_in_usd: 4242.17, fdv_usd: 98765.43 })},
        '/onchain/pools/megafilter', ${fetchedAt})`;
    await sql`
      INSERT INTO ohlcv_fetches (pool_address, series_pool, before_timestamp, status, n_candles,
        source_endpoint, fetched_at)
      VALUES (${p.pool}, ${p.pool}, ${t0 + 31 * 86400}, 200, 744, ${ohlcvPath}, ${fetchedAt})`;
    const rows = candles(t0, p.rug, i).map((c) => ({
      pool_address: p.pool,
      series_pool: p.pool,
      ts: c[0],
      open: c[1],
      high: c[2],
      low: c[3],
      close: c[4],
      volume_usd: c[5],
      source_endpoint: ohlcvPath,
      fetched_at: fetchedAt,
    }));
    await sql`INSERT INTO ohlcv_hourly ${sql(rows)}`;
  }
  await buildCards({ sql, log: () => {} }, { nowTs: T_BASE + 60 * 86400 });
  return pools;
}

export async function seedSets(sql: Sql) {
  const key = "11".repeat(32);
  const mk = (kind: "practice" | "quick" | "royale", size: number) =>
    createCardSet(
      { sql, log: () => {} },
      { kind, size, seed: `it-${kind}-${size}`, saltKeyHex: key },
    );
  const practice = await mk("practice", 6);
  const quick = await mk("quick", 6);
  const royale = await mk("royale", 4);
  const daily = await mk("practice", 4);
  await sql`UPDATE card_sets SET published_tx = 'publishTx' || set_id`;
  return { practice, quick, royale, daily };
}
