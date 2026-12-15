// Test fixture for the Daily Challenge: a synthetic Practice set built with the real pipeline
// hashing (buildLeaves from src/data/sets.ts, hash scheme v1). Tests only; it is never mounted
// in the server, because the cards are made up (rule 5). Addresses are sha256-derived, not tokens.

import { createHash } from "node:crypto";
import { getAddressDecoder } from "@solana/kit";
import type { CardFeatures, ChartPoint } from "../data/features.ts";
import { R6_V1 } from "../data/rules.ts";
import { buildLeaves, type Candidate } from "../data/sets.ts";
import { publicSources } from "../data/sources.ts";
import type { DailySource, PracticeSet, RevealedCard, SafeCard } from "./source.ts";

const addr = (seed: string) =>
  getAddressDecoder().decode(createHash("sha256").update(seed).digest()) as string;

/** Values that exist only "today" or only after the reveal; no pre-reveal response may hold them. */
export interface Secret {
  name: string;
  symbol: string;
  mint: string;
  pool: string;
  launchedAt: number;
  coingeckoCoinId: string | null;
  label: "RUG" | "RUN";
  /** Today's values, as the live pool would report them (never on a card). */
  today: { fdv_usd: number; reserve_usd: number; holders: number; price_usd: number };
}

function chart(seed: number, endIndex: number): ChartPoint[] {
  return Array.from({ length: 24 }, (_, h) => {
    const c = h === 23 ? 100 : 100 + ((endIndex - 100) * (23 - h)) / 23 + ((h * seed) % 7);
    return { h, o: c, hi: c * 1.08, lo: c * 0.93, c, v: 1000 + h * 37 + seed };
  });
}

/** Card features repeat every 6 leaves, so each fact case appears in every set size. */
function features(leaf: number): CardFeatures {
  const i = leaf % 6;
  return {
    v: 1,
    venue: i % 2 ? "pumpswap" : "meteora-damm-v2",
    graduated_in_window: i % 3 === 0 ? null : false,
    price: {
      price_change_pct: i === 2 ? null : -87.25 + i * 31.5,
      drawdown_from_high_pct: -93.1 + i * 4.2,
      runup_max_pct: 412.5 + i,
      volatility_hourly: 0.41 + i / 100,
    },
    volume: {
      volume_usd: 48_210.55 + i * 10_000,
      active_hours: 18 + i,
      last6h_volume_share: 0.004 + i / 100,
      first6h_volume_share: 0.94 - i / 50,
      top_hour_volume_share: 0.31,
      hours_since_last_trade: 0,
    },
    trades:
      i === 4
        ? null
        : {
            trades: 1900 + i,
            buys: 800,
            sells: 1100 + i,
            sell_share: 0.58 - i / 100,
            sell_volume_share: 0.55,
            unique_wallets: 1204 + i,
            unique_buyers: 700,
            unique_sellers: 650,
            trades_per_wallet: 1.6,
            median_trade_usd: 12.4,
            top5_wallet_volume_share: 0.21,
            complete: i !== 1,
          },
    liquidity: null,
    chart: chart(i + 1, 900 - i * 120),
  };
}

export const FIXTURE_SALT_KEY = "11".repeat(32);

export interface Fixture {
  set: PracticeSet;
  cards: { safe: SafeCard; reveal: RevealedCard; secret: Secret }[];
  source: DailySource & { revealCalls: number };
}

/** A Practice set of `n` cards, published at `publishedAt` (unix s), set id 7. */
export function makeFixture(publishedAt: number, n = 16, setId = 7): Fixture {
  const secrets: Secret[] = Array.from({ length: n }, (_, i) => ({
    name: `Fixturedog Coin ${i}`,
    symbol: `FXD${i}`,
    mint: addr(`fixture-mint-${i}`),
    pool: addr(`fixture-pool-${i}`),
    launchedAt: 1_765_000_000 + i * 86_400 + 1234,
    coingeckoCoinId: i === 0 ? "fixturedog-coin" : null,
    label: i % 2 ? "RUN" : "RUG",
    today: {
      fdv_usd: 987_654.321 + i,
      reserve_usd: 43_210.987 + i,
      holders: 77_777 + i,
      price_usd: 0.000_012_345_6 + i / 1e9,
    },
  }));
  const feats = secrets.map((_, i) => features(i));
  const snap = (i: number) => createHash("sha256").update(JSON.stringify(feats[i])).digest("hex");
  const cands: Candidate[] = secrets.map((s, i) => ({
    pool_address: s.pool,
    base_token: s.mint,
    venue: feats[i]?.venue as string,
    launch_week: "2026-10-05",
    label: s.label,
    snapshot_sha256: snap(i),
  }));
  const built = buildLeaves(setId, cands, R6_V1, FIXTURE_SALT_KEY);
  const set: PracticeSet = {
    setId,
    root: built.root,
    leafCount: n,
    publishedAt,
    ruleCode: R6_V1.code,
    ruleVersion: R6_V1.version,
  };
  const cards = built.leaves.map((l, i) => {
    const s = secrets[i] as Secret;
    return {
      secret: s,
      safe: {
        leafIndex: i,
        features: feats[i] as CardFeatures,
        // As dbDailySource serves them: the stored request paths (pool + window) made public.
        sources: publicSources([
          {
            part: "price,volume,chart",
            endpoint: `/onchain/networks/solana/pools/${s.pool}/ohlcv/hour?before_timestamp=${s.launchedAt + 86_400}&limit=26`,
            fetched_at: new Date((s.launchedAt + 90_000) * 1000).toISOString(),
          },
        ]),
      },
      reveal: {
        leafIndex: i,
        outcome: l.outcome,
        name: s.name,
        symbol: s.symbol,
        mint: s.mint,
        pool: s.pool,
        launchedAt: s.launchedAt,
        coingeckoCoinId: s.coingeckoCoinId,
        snapshotSha256: l.snapshot_sha256,
        metaHash: l.meta_hash,
        salt: l.salt,
        leafHash: l.leaf_hash,
        proof: l.proof,
      } satisfies RevealedCard,
    };
  });
  const source = {
    revealCalls: 0,
    set: async () => set,
    card: async (id: number, leaf: number) => (id === setId ? (cards[leaf]?.safe ?? null) : null),
    reveal: async (id: number, leaf: number) => {
      source.revealCalls++;
      return id === setId ? (cards[leaf]?.reveal ?? null) : null;
    },
  };
  return { set, cards, source };
}
