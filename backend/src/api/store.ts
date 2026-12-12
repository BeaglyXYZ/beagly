import type { CardFeaturesV1, DisguisedCard, Reveal, Side, Source } from "@beagly/shared";
import type { Sql } from "../data/db.ts";
import { loadSeries } from "../data/ohlcv.ts";
import { RULES } from "../data/rules.ts";
import { publicSources, type StoredSource } from "../data/sources.ts";
import type { CardInPlay, HistoryCard } from "../detective/detective.ts";
import { cardInPlay, loadRevealedHistory, type PublicLeaves } from "../detective/history.ts";
import { cardSetAddress } from "./chain.ts";
import { assertNoIdentity, cardAlias, revealCharts } from "./reveal.ts";

export interface SetRow {
  setId: number;
  kind: "practice" | "quick" | "royale";
  ruleVersion: string;
  root: string;
  leafCount: number;
  publishTx: string;
  publishedAt: number;
}

export type BaseReveal = Omit<Reveal, "clues">;

const SETS_TTL_MS = 60_000;
const HISTORY_TTL_MS = 30_000;

export interface StoreOptions {
  dataset: Sql;
  game: Sql;
  programId: string;
  practiceSetId: number;
  now?: () => number;
}

export function createStore(o: StoreOptions) {
  const { dataset: sql, game } = o;
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  let sets: { at: number; v: Promise<Map<number, SetRow>> } | null = null;
  const cards = new Map<string, Promise<DisguisedCard | null>>();
  const reveals = new Map<string, Promise<BaseReveal | null>>();
  const inPlay = new Map<string, Promise<CardInPlay | null>>();
  let practiceHistory: Promise<HistoryCard[]> | null = null;
  let revealedHistory: { at: number; v: Promise<HistoryCard[]> } | null = null;

  async function loadSets(): Promise<Map<number, SetRow>> {
    const rows = await sql`
      SELECT set_id, kind, rule_version, merkle_root, leaf_count, published_tx,
        extract(epoch FROM created_at)::bigint AS created
      FROM card_sets WHERE published_tx IS NOT NULL ORDER BY set_id`;
    const daily = rows.filter((r) => r.kind === "practice").at(-1);
    const out = new Map<number, SetRow>();
    for (const r of rows) {
      if (r === daily) continue;
      out.set(Number(r.set_id), {
        setId: Number(r.set_id),
        kind: r.kind as SetRow["kind"],
        ruleVersion: String(r.rule_version),
        root: String(r.merkle_root),
        leafCount: Number(r.leaf_count),
        publishTx: String(r.published_tx),
        publishedAt: Number(r.created),
      });
    }
    return out;
  }

  async function all(): Promise<Map<number, SetRow>> {
    if (!sets || Date.now() - sets.at > SETS_TTL_MS) {
      const v = loadSets();
      sets = { at: Date.now(), v };
      v.catch(() => {
        sets = null;
      });
    }
    return sets.v;
  }

  async function set(setId: number): Promise<SetRow | null> {
    return (await all()).get(setId) ?? null;
  }

  function memo<T>(m: Map<string, Promise<T>>, key: string, f: () => Promise<T>): Promise<T> {
    let p = m.get(key);
    if (!p) {
      p = f();
      m.set(key, p);
      p.catch(() => m.delete(key));
    }
    return p;
  }

  async function buildCard(s: SetRow, leafIndex: number): Promise<DisguisedCard | null> {
    const [r] = await sql`
      SELECT c.features, c.sources, c.base_token, c.t0, p.pool_name, p.base_symbol,
        p.quote_token, l.pool_address
      FROM card_set_leaves l
        JOIN cards c ON c.pool_address = l.pool_address
        LEFT JOIN pools p ON p.pool_address = l.pool_address
      WHERE l.set_id = ${s.setId} AND l.leaf_index = ${leafIndex}`;
    if (!r) return null;
    const card: DisguisedCard = {
      setId: s.setId,
      leafIndex,
      alias: cardAlias(s.setId, leafIndex),
      features: r.features as CardFeaturesV1,
      sources: publicSources(r.sources as StoredSource[]),
    };
    assertNoIdentity(JSON.stringify(card), [
      r.pool_address as string,
      r.base_token as string,
      r.pool_name as string | null,
      r.base_symbol as string | null,
      String(r.t0),
    ]);
    return card;
  }

  async function series(pool: string, origin: string) {
    if (origin === "live") {
      const [r] = await sql`
        SELECT series FROM live_outcomes WHERE pool_address = ${pool}
        ORDER BY horizon_days DESC LIMIT 1`;
      if (r) return r.series as [number, number, number, number, number, number][];
    }
    return (await loadSeries({ sql }, pool)).merged;
  }

  async function buildReveal(s: SetRow, leafIndex: number): Promise<BaseReveal | null> {
    const [r] = await sql`
      SELECT l.outcome, l.pool_address, l.snapshot_sha256, l.meta_hash, l.salt, l.leaf_hash,
        l.proof, c.base_token, c.t0, c.origin, c.sources, p.pool_name, p.base_symbol,
        p.base_coingecko_coin_id, o.p0, o.ratio, o.daily_volumes
      FROM card_set_leaves l
        JOIN cards c ON c.pool_address = l.pool_address
        LEFT JOIN pools p ON p.pool_address = l.pool_address
        LEFT JOIN outcomes o ON o.pool_address = l.pool_address AND o.rule_version = ${s.ruleVersion}
      WHERE l.set_id = ${s.setId} AND l.leaf_index = ${leafIndex}`;
    if (!r) return null;
    const pool = String(r.pool_address);
    const mint = String(r.base_token);
    const t0 = Number(r.t0);
    const rule = RULES.find((x) => x.version === s.ruleVersion);
    if (!rule) throw new Error(`unknown rule ${s.ruleVersion}`);
    const symbol =
      (r.base_symbol as string | null) ??
      ((r.pool_name as string | null)?.split(" / ")[0]?.trim() || "unknown");
    const coinId = r.base_coingecko_coin_id as string | null;
    const charts =
      r.p0 === null
        ? { chartToAnswer: [], chartAfter: [] }
        : revealCharts(await series(pool, String(r.origin)), t0, Number(r.p0), rule.horizonDays);
    const outcome: Side = Number(r.outcome) === 1 ? "RUG" : "RUN";
    return {
      setId: s.setId,
      leafIndex,
      outcome,
      ruleVersion: s.ruleVersion,
      identity: {
        name: symbol,
        symbol,
        mint,
        pool,
        launchedAt: t0,
        geckoterminalTokenUrl: `https://www.geckoterminal.com/solana/tokens/${mint}`,
        geckoterminalPoolUrl: `https://www.geckoterminal.com/solana/pools/${pool}`,
        coingeckoUrl: coinId
          ? `https://www.coingecko.com/en/coins/${encodeURIComponent(coinId)}`
          : null,
      },
      ...charts,
      ruleInputs: {
        priceRatio: r.ratio === null ? null : Number(r.ratio),
        dailyVolumesUsd: ((r.daily_volumes ?? []) as number[]).slice(-rule.deadDays),
      },
      sources: (r.sources as StoredSource[]).map(
        (x): Source => ({
          part: x.part,
          endpoint: x.endpoint,
          fetchedAt: x.fetched_at ? Math.floor(Date.parse(x.fetched_at) / 1000) : null,
        }),
      ),
      proof: {
        snapshotSha256: String(r.snapshot_sha256),
        metaHash: String(r.meta_hash),
        salt: String(r.salt),
        leafHash: String(r.leaf_hash),
        path: r.proof as string[],
        root: s.root,
        cardSetAddress: await cardSetAddress(s.setId, o.programId),
        publishTx: s.publishTx,
      },
    };
  }

  async function loadRevealed(): Promise<HistoryCard[]> {
    const rows = await game`
      SELECT set_id, leaf_index, revealed_at FROM revealed_leaves WHERE revealed_at <= ${now()}`;
    const bySet = new Map<number, PublicLeaves>();
    for (const r of rows) {
      const id = Number(r.set_id);
      if (id === o.practiceSetId) continue;
      const s = await set(id);
      if (!s || s.kind === "practice") continue;
      const e = bySet.get(id) ?? { setId: id, leaves: [] };
      e.leaves?.push({ leafIndex: Number(r.leaf_index), revealedAt: Number(r.revealed_at) });
      bySet.set(id, e);
    }
    return loadRevealedHistory(sql, [...bySet.values()]);
  }

  return {
    all,
    set,
    card: (s: SetRow, leafIndex: number) =>
      memo(cards, `${s.setId}:${leafIndex}`, () => buildCard(s, leafIndex)),
    baseReveal: (s: SetRow, leafIndex: number) =>
      memo(reveals, `${s.setId}:${leafIndex}`, () => buildReveal(s, leafIndex)),
    cardInPlay: (s: SetRow, leafIndex: number) =>
      memo(inPlay, `${s.setId}:${leafIndex}`, () => cardInPlay(sql, s.setId, leafIndex)),
    async isRevealed(setId: number, leafIndex: number, now: number): Promise<boolean> {
      const [r] = await game`
        SELECT 1 FROM revealed_leaves
        WHERE set_id = ${setId} AND leaf_index = ${leafIndex} AND revealed_at <= ${now}`;
      return Boolean(r);
    },
    async history(): Promise<HistoryCard[]> {
      if (!practiceHistory) {
        const p = await set(o.practiceSetId);
        practiceHistory =
          p && p.kind === "practice"
            ? loadRevealedHistory(sql, [{ setId: p.setId, revealedAt: p.publishedAt }])
            : Promise.resolve([]);
        practiceHistory.catch(() => {
          practiceHistory = null;
        });
      }
      if (!revealedHistory || Date.now() - revealedHistory.at > HISTORY_TTL_MS) {
        const practice = practiceHistory;
        const v = (async () => [...(await practice), ...(await loadRevealed())])();
        revealedHistory = { at: Date.now(), v };
        v.catch(() => {
          revealedHistory = null;
        });
      }
      return revealedHistory.v;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
