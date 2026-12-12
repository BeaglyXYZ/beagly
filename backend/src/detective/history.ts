// The Detective's history for the game (#70): only cards whose answer is already public. Read-only
// SELECTs from the dataset schema; the caller decides what is public and passes it in, so the
// loader never guesses a reveal time.
//
// - Practice sets: the answer of every card is served on demand right after a pick, so the whole
//   set is public from its publish time. Never pass the Daily Challenge set here.
// - Daily Challenge: only the leaves of closed days, each from the end of its day.
// - Quick / Royale: only settled cards, each from its settle time (passed by the caller).
// Ids are "set:leaf", the same id the card in play gets from `cardInPlay`, and every row carries
// its base token, so `revealedPool` leaves out the card in play and every card of its token.
import type { Sql } from "../data/db.ts";
import type { CardFeatures } from "../data/features.ts";
import type { Label } from "../data/rules.ts";
import type { CardInPlay, HistoryCard } from "./detective.ts";
import { detectiveVector } from "./features.ts";

export interface PublicLeaves {
  setId: number;
  /** Unix seconds the whole set became public (Practice: devnet publish time). */
  revealedAt?: number;
  /** Or per leaf (Daily closed days, settled Quick / Royale cards). */
  leaves?: { leafIndex: number; revealedAt: number }[];
}

export const cardId = (setId: number, leafIndex: number) => `${setId}:${leafIndex}`;

const label = (outcome: unknown): Label => (Number(outcome) === 1 ? "RUG" : "RUN");

/** History rows for the given public sets / leaves, labelled with each set's own rule. */
export async function loadRevealedHistory(sql: Sql, sets: PublicLeaves[]): Promise<HistoryCard[]> {
  const out: HistoryCard[] = [];
  for (const s of sets) {
    if (s.revealedAt === undefined && !s.leaves) continue;
    const at = new Map((s.leaves ?? []).map((l) => [l.leafIndex, l.revealedAt]));
    const only = s.revealedAt === undefined ? [...at.keys()] : null;
    if (only && only.length === 0) continue;
    const rows = await sql`
      SELECT l.leaf_index, l.outcome, c.base_token, c.features, cs.rule_version
      FROM card_set_leaves l
        JOIN card_sets cs ON cs.set_id = l.set_id
        JOIN cards c ON c.pool_address = l.pool_address
      WHERE l.set_id = ${s.setId} ${only ? sql`AND l.leaf_index IN ${sql(only)}` : sql``}
      ORDER BY l.leaf_index`;
    for (const r of rows) {
      const leaf = Number(r.leaf_index);
      out.push({
        id: cardId(s.setId, leaf),
        token: String(r.base_token),
        setId: s.setId,
        x: detectiveVector(r.features as CardFeatures),
        ruleVersion: String(r.rule_version),
        label: label(r.outcome),
        revealedAt: s.revealedAt ?? (at.get(leaf) as number),
      });
    }
  }
  return out;
}

/** The card in play: its six T0+24h values, id and token only (never its outcome). */
export async function cardInPlay(
  sql: Sql,
  setId: number,
  leafIndex: number,
): Promise<CardInPlay | null> {
  const [r] = await sql`
    SELECT c.base_token, c.features
    FROM card_set_leaves l JOIN cards c ON c.pool_address = l.pool_address
    WHERE l.set_id = ${setId} AND l.leaf_index = ${leafIndex}`;
  if (!r) return null;
  return {
    id: cardId(setId, leafIndex),
    token: String(r.base_token),
    x: detectiveVector(r.features as CardFeatures),
  };
}
