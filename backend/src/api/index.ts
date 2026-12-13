import type {
  DealResponse,
  DisguisedCard,
  Hint,
  HintsResponse,
  PracticeNextResponse,
  PredictResponse,
  Reveal,
  RevealResponse,
  RoundPhase,
  RoundResponse,
  Side,
} from "@beagly/shared";
import { ATTRIBUTION } from "@beagly/shared";
import { type Context, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { Sql } from "../data/db.ts";
import {
  type Hint as DetectiveHint,
  hints as detectiveHints,
  explainReveal,
  type HistoryCard,
} from "../detective/detective.ts";
import { clientIp } from "../relay/index.ts";
import { createLimiter } from "../relay/limiter.ts";
import { type ChainReader, cardSetAddress, type RoomView } from "./chain.ts";
import { createStore, type SetRow, type Store } from "./store.ts";

export { type ChainReader, cardSetAddress, rpcChainReader } from "./chain.ts";

export interface CardApiDeps {
  /** Trusted proxies in front of the app (`TRUSTED_PROXY_HOPS`), see `clientIp`. */
  proxyHops?: number;
  dataset: Sql;
  game: Sql;
  chain: ChainReader;
  programId: string;
  practiceSetId: number;
  dailySetId: number;
  chainReadsPerIpPerMinute?: number;
  now?: () => number;
}

export const DEFAULT_CHAIN_READS_PER_IP_PER_MINUTE = 300;

const fail = (c: Context, status: ContentfulStatusCode, code: string, message: string) =>
  c.json({ error: { code, message } }, status);

const INDEX = /^\d{1,9}$/;
const idx = (s: string | undefined): number | null => (s && INDEX.test(s) ? Number(s) : null);

const predictBody = z.object({
  setId: z.number().int().min(0),
  leafIndex: z.number().int().min(0),
  side: z.enum(["RUG", "RUN"]),
});

const toHint = (h: DetectiveHint): Hint => ({
  feature: h.feature,
  text: h.text.en,
  bucketRugShare: h.bucket.rugRate,
  bucketN: h.bucket.n,
  baseRugShare: h.base.rugRate,
  pointsTo: h.pointsTo,
});

function phaseOf(r: RoomView, now: number): { phase: RoundPhase; endsAt: number | null } {
  switch (r.status) {
    case "Open":
      return { phase: "lobby", endsAt: r.startTs };
    case "AwaitingDraw":
      return { phase: "drawing", endsAt: null };
    case "Picking":
      return now < r.pickDeadline
        ? { phase: "picking", endsAt: r.pickDeadline }
        : { phase: "revealing", endsAt: r.revealDeadline };
    case "Finished":
      return { phase: "finished", endsAt: null };
    default:
      return { phase: "cancelled", endsAt: null };
  }
}

export function cardApi(deps: CardApiDeps) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const store: Store = createStore(deps);
  const detective = new WeakMap<object, Map<string, unknown>>();
  async function cached<T>(key: string, f: (history: HistoryCard[]) => T): Promise<T> {
    const history = await store.history();
    let m = detective.get(history);
    if (!m) {
      m = new Map();
      detective.set(history, m);
    }
    if (!m.has(key)) m.set(key, f(history));
    return m.get(key) as T;
  }
  const app = new Hono();
  const chainReads = createLimiter({
    max: deps.chainReadsPerIpPerMinute ?? DEFAULT_CHAIN_READS_PER_IP_PER_MINUTE,
    windowMs: 60_000,
  });
  const rateLimited = (c: Context) =>
    chainReads.take(clientIp(c, deps.proxyHops))
      ? null
      : fail(c, 429, "rate_limited", "Too many requests. Please wait a minute.");

  async function setOfAddress(addr: string, kind: SetRow["kind"]) {
    for (const s of (await store.all()).values())
      if (s.kind === kind && (await cardSetAddress(s.setId, deps.programId)) === addr) return s;
    return null;
  }

  async function liveDeal(dealAddress: string) {
    const d = await deps.chain.quickDeal(dealAddress);
    if (!d)
      return {
        error: ["not_found", "No Quick deal at this address."] as const,
        status: 404 as const,
      };
    const s = await setOfAddress(d.cardSet, "quick");
    if (!s)
      return {
        error: ["not_found", "No Quick deal at this address."] as const,
        status: 404 as const,
      };
    if (d.status !== "Dealt")
      return {
        error: ["not_drawn", "The cards of this deal are not drawn yet."] as const,
        status: 409 as const,
      };
    if (now() >= d.expiresAt)
      return { error: ["deal_expired", "This deal has expired."] as const, status: 410 as const };
    const open = d.cards.slice(0, d.count).filter((_, i) => ((d.predictedMask >>> i) & 1) === 0);
    return { error: null, set: s, leaves: open, expiresAt: d.expiresAt };
  }

  async function liveRoom(roomAddress: string) {
    const r = await deps.chain.room(roomAddress);
    if (!r) return null;
    const s = await setOfAddress(r.cardSet, "royale");
    return s ? { room: r, set: s } : null;
  }

  async function withClues(s: SetRow, leafIndex: number): Promise<Reveal | null> {
    const base = await store.baseReveal(s, leafIndex);
    const card = await store.cardInPlay(s, leafIndex);
    if (!base || !card) return null;
    const r = await cached(`reveal:${s.setId}:${leafIndex}`, (history) =>
      explainReveal(card, base.outcome, history, { ruleVersion: s.ruleVersion, asOf: now() }),
    );
    return {
      ...base,
      clues: { missed: r.clues.map(toHint), misleading: r.against.map(toHint) },
    };
  }

  app.get("/v1/practice/next", async (c) => {
    const setId = c.req.query("set") === undefined ? deps.practiceSetId : idx(c.req.query("set"));
    const s = setId === null ? null : await store.set(setId);
    if (s?.kind !== "practice") return fail(c, 404, "not_found", "No such Practice set.");
    const exclude = new Set(
      (c.req.query("exclude") ?? "")
        .split(",")
        .map((x) => idx(x.trim()))
        .filter((x): x is number => x !== null),
    );
    const free: number[] = [];
    for (let i = 0; i < s.leafCount; i++) if (!exclude.has(i)) free.push(i);
    if (free.length === 0) return fail(c, 404, "no_cards", "You have seen every card in this set.");
    const leaf = free[Math.floor(Math.random() * free.length)] as number;
    const card = await store.card(s, leaf);
    if (!card) return fail(c, 404, "not_found", "Card not found.");
    return c.json({ card, attribution: ATTRIBUTION } satisfies PracticeNextResponse);
  });

  app.post("/v1/practice/predict", async (c) => {
    const parsed = predictBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "bad_request", "Send setId, leafIndex and side.");
    const { setId, leafIndex, side } = parsed.data;
    const s = await store.set(setId);
    if (s?.kind !== "practice") return fail(c, 404, "not_found", "No such Practice set.");
    if (leafIndex >= s.leafCount) return fail(c, 404, "not_found", "Card not found.");
    const reveal = await withClues(s, leafIndex);
    if (!reveal) return fail(c, 404, "not_found", "Card not found.");
    return c.json({
      correct: reveal.outcome === (side as Side),
      reveal,
      attribution: ATTRIBUTION,
    } satisfies PredictResponse);
  });

  app.get("/v1/reveal/:setId/:leafIndex", async (c) => {
    const setId = idx(c.req.param("setId"));
    const leafIndex = idx(c.req.param("leafIndex"));
    const s = setId === null ? null : await store.set(setId);
    if (!s || leafIndex === null || leafIndex >= s.leafCount)
      return fail(c, 404, "not_found", "Card not found.");
    if (s.kind !== "practice" && !(await store.isRevealed(s.setId, leafIndex, now())))
      return fail(c, 403, "not_revealed", "This card is revealed once its result is on Solana.");
    const [reveal, card] = await Promise.all([withClues(s, leafIndex), store.card(s, leafIndex)]);
    if (!reveal || !card) return fail(c, 404, "not_found", "Card not found.");
    return c.json({ card, reveal, attribution: ATTRIBUTION } satisfies RevealResponse);
  });

  app.get("/v1/quick/deal/:dealAddress", async (c) => {
    const limited = rateLimited(c);
    if (limited) return limited;
    const d = await liveDeal(c.req.param("dealAddress"));
    if (d.error) return fail(c, d.status, d.error[0], d.error[1]);
    const cards: DisguisedCard[] = [];
    for (const leaf of d.leaves) {
      const card = leaf < d.set.leafCount ? await store.card(d.set, leaf) : null;
      if (card) cards.push(card);
    }
    return c.json({
      cards,
      expiresAt: d.expiresAt,
      attribution: ATTRIBUTION,
    } satisfies DealResponse);
  });

  app.get("/v1/rooms/:address/round", async (c) => {
    const limited = rateLimited(c);
    if (limited) return limited;
    const x = await liveRoom(c.req.param("address"));
    if (!x) return fail(c, 404, "not_found", "No Battle Royale room at this address.");
    const { phase, endsAt } = phaseOf(x.room, now());
    const playing = phase === "picking" || phase === "revealing";
    const card =
      playing && x.room.card < x.set.leafCount ? await store.card(x.set, x.room.card) : null;
    return c.json({
      round: x.room.round,
      phase,
      endsAt,
      card,
      attribution: ATTRIBUTION,
    } satisfies RoundResponse);
  });

  app.get("/v1/cards/:setId/:leafIndex/hints", async (c) => {
    const setId = idx(c.req.param("setId"));
    const leafIndex = idx(c.req.param("leafIndex"));
    const s = setId === null ? null : await store.set(setId);
    if (!s || leafIndex === null || leafIndex >= s.leafCount)
      return fail(c, 404, "not_found", "Card not found.");
    const reads =
      (s.kind === "quick" && c.req.query("deal")) || (s.kind === "royale" && c.req.query("room"));
    const limited = reads ? rateLimited(c) : null;
    if (limited) return limited;
    let inPlay = s.kind === "practice";
    if (s.kind === "quick" && c.req.query("deal")) {
      const d = await liveDeal(c.req.query("deal") as string);
      inPlay = !d.error && d.set.setId === s.setId && d.leaves.includes(leafIndex);
    }
    if (s.kind === "royale" && c.req.query("room")) {
      const x = await liveRoom(c.req.query("room") as string);
      const p = x ? phaseOf(x.room, now()).phase : null;
      inPlay =
        x !== null &&
        x.set.setId === s.setId &&
        x.room.card === leafIndex &&
        (p === "picking" || p === "revealing");
    }
    if (!inPlay) return fail(c, 403, "not_in_play", "Hints are shown for the card in play.");
    const card = await store.cardInPlay(s, leafIndex);
    if (!card) return fail(c, 404, "not_found", "Card not found.");
    const r = await cached(`hints:${s.setId}:${leafIndex}`, (history) =>
      detectiveHints(card, history, { ruleVersion: s.ruleVersion, asOf: now() }),
    );
    return c.json({
      detectiveVersion: r.detectiveVersion,
      ruleVersion: r.ruleVersion,
      hints: r.hints.map(toHint),
      attribution: ATTRIBUTION,
    } satisfies HintsResponse);
  });

  app.onError((e, c) => {
    console.error(`card api: ${e.message}`);
    return fail(c, 500, "internal", "Something went wrong. Please try again.");
  });

  return app;
}
