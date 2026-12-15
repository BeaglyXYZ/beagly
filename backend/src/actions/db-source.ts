// DailySource over the dataset tables: the Practice set DAILY_SET_ID with a publish tx, its cards
// (leak-checked T0+24h features only) and, after the day closes, the reveal. Open the connection
// read-only (`openDb(url, "dataset", { readOnly: true })`): the Blink never writes.

import { assertNoIdentity } from "../api/reveal.ts";
import type { Sql } from "../data/db.ts";
import type { CardFeatures } from "../data/features.ts";
import { publicSources, type StoredSource } from "../data/sources.ts";
import type { DailySource, PracticeSet, RevealedCard, SafeCard } from "./source.ts";

/** Base token symbol from a GeckoTerminal pool name such as "JPM / SOL". */
const baseFromPoolName = (name: string | null): string | null =>
  name ? (name.split(" / ")[0]?.trim() ?? null) || null : null;

export async function dailySetError(sql: Sql, setId: number): Promise<string | null> {
  const [s] = await sql`
    SELECT 1 FROM card_sets
    WHERE set_id = ${setId} AND kind = 'practice' AND published_tx IS NOT NULL`;
  return s ? null : `DAILY_SET_ID ${setId} is not a published Practice set`;
}

export function dbDailySource(sql: Sql, setId: number): DailySource {
  return {
    async set(): Promise<PracticeSet | null> {
      const [s] = await sql`
        SELECT set_id, merkle_root, leaf_count, rule_code, rule_version,
          extract(epoch FROM created_at)::bigint AS created
        FROM card_sets
        WHERE set_id = ${setId} AND kind = 'practice' AND published_tx IS NOT NULL`;
      if (!s) return null;
      return {
        setId: Number(s.set_id),
        root: String(s.merkle_root),
        leafCount: Number(s.leaf_count),
        // Replaced by CardSet.published_at from devnet when the onchain reader is configured.
        publishedAt: Number(s.created),
        ruleCode: Number(s.rule_code),
        ruleVersion: String(s.rule_version),
      };
    },

    async card(setId, leafIndex): Promise<SafeCard | null> {
      // The leak-checked T0+24h features and the public form of their sources, nothing newer. The
      // identity columns are read only to check that none of them reached the card.
      const [r] = await sql`
        SELECT c.features, c.sources, c.base_token, c.t0, l.pool_address, p.pool_name, p.base_symbol
        FROM card_set_leaves l
          JOIN cards c ON c.pool_address = l.pool_address
          LEFT JOIN pools p ON p.pool_address = l.pool_address
        WHERE l.set_id = ${setId} AND l.leaf_index = ${leafIndex}`;
      if (!r) return null;
      const card: SafeCard = {
        leafIndex,
        features: r.features as CardFeatures,
        sources: publicSources((r.sources ?? []) as StoredSource[]),
      };
      assertNoIdentity(card, {
        pool: String(r.pool_address),
        mint: String(r.base_token),
        t0: String(r.t0),
        symbol: (r.base_symbol as string | null) ?? null,
        poolName: (r.pool_name as string | null) ?? null,
      });
      return card;
    },

    async reveal(setId, leafIndex): Promise<RevealedCard | null> {
      const [r] = await sql`
        SELECT l.outcome, l.pool_address, l.snapshot_sha256, l.meta_hash, l.salt, l.leaf_hash, l.proof,
          c.base_token, c.t0, p.pool_name, p.base_symbol, p.base_coingecko_coin_id
        FROM card_set_leaves l
          JOIN cards c ON c.pool_address = l.pool_address
          LEFT JOIN pools p ON p.pool_address = l.pool_address
        WHERE l.set_id = ${setId} AND l.leaf_index = ${leafIndex}`;
      if (!r) return null;
      // We store the pool name and symbol, not the token's full name: show the symbol for both.
      const symbol = (r.base_symbol as string | null) ?? baseFromPoolName(r.pool_name) ?? "unknown";
      return {
        leafIndex,
        outcome: Number(r.outcome) === 1 ? 1 : 0,
        name: symbol,
        symbol,
        mint: String(r.base_token),
        pool: String(r.pool_address),
        launchedAt: Number(r.t0),
        coingeckoCoinId: (r.base_coingecko_coin_id as string | null) ?? null,
        snapshotSha256: String(r.snapshot_sha256),
        metaHash: String(r.meta_hash),
        salt: String(r.salt),
        leafHash: String(r.leaf_hash),
        proof: r.proof as string[],
      };
    },
  };
}
