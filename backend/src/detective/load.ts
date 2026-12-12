// Read-only loader for the dev CLI (`data:detective`): SELECTs from the dataset schema, never writes.
import type { Sql } from "../data/db.ts";
import type { CardFeatures } from "../data/features.ts";
import type { Label } from "../data/rules.ts";
import type { CardInPlay, HistoryCard } from "./detective.ts";
import { detectiveVector } from "./features.ts";

export interface LoadedCard extends CardInPlay {
  baseToken: string;
  label: Label | null;
}

/** One card by pool address, with its label under the rule (for the reveal step). */
export async function loadCard(
  sql: Sql,
  pool: string,
  ruleVersion: string,
): Promise<LoadedCard | null> {
  const [r] = await sql`
    SELECT c.pool_address, c.base_token, c.features, o.label
    FROM cards c LEFT JOIN outcomes o ON o.pool_address = c.pool_address AND o.rule_version = ${ruleVersion}
    WHERE c.pool_address = ${pool}`;
  if (!r) return null;
  return {
    id: r.pool_address as string,
    baseToken: r.base_token as string,
    x: detectiveVector(r.features as CardFeatures),
    label: (r.label as Label | null) ?? null,
  };
}

/**
 * Qualifying cards, one per token (earliest pool), with their labels. Dev aid: every stored
 * outcome is treated as revealed at `revealedAt`. The game passes only cards whose round closed.
 * `excludeBaseToken` drops every pool of the card in play's token (another pool of the same token
 * would carry nearly the same answer).
 */
export async function loadHistory(
  sql: Sql,
  ruleVersion: string,
  o: { revealedAt?: number; excludeBaseToken?: string } = {},
): Promise<HistoryCard[]> {
  const exclude = o.excludeBaseToken ?? "";
  const revealedAt = o.revealedAt ?? 0;
  const rows = await sql`
    SELECT DISTINCT ON (c.base_token) c.pool_address, c.features, o.label, l.set_id
    FROM cards c
    JOIN outcomes o ON o.pool_address = c.pool_address AND o.rule_version = ${ruleVersion}
    LEFT JOIN card_set_leaves l ON l.pool_address = c.pool_address
    WHERE c.qualifies AND c.base_token <> ${exclude}
    ORDER BY c.base_token, c.t0`;
  return rows.map((r) => ({
    id: r.pool_address as string,
    setId: (r.set_id as number | null) ?? null,
    x: detectiveVector(r.features as CardFeatures),
    ruleVersion,
    label: r.label as Label,
    revealedAt,
  }));
}
