// Where the Daily Challenge gets its card, and how the card of a day is chosen.
//
// The card of day D is a pure function of public data: the published Practice set's Merkle root,
// its leaf count and its publish time. The challenge starts the UTC day after the set was
// published, and day k of the challenge plays leaf `order[k]`, where `order` sorts the leaf
// indices by sha256("beagly:daily:v1" || root || u32 LE index). Once the root is on Solana, the
// operator cannot choose which card plays on which day. A set plays each card once: after
// `leafCount` days it is exhausted, because a replayed card's answer is already public.
import { createHash } from "node:crypto";
import type { PublicSource } from "@beagly/shared";
import type { CardFeatures } from "../data/features.ts";

export const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** UTC day id, `YYYY-MM-DD`. */
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Start of a UTC day in ms, or null if `day` is not a real `YYYY-MM-DD` date. */
export function dayStart(day: string): number | null {
  if (!DAY_RE.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(ms) && dayOf(ms) === day ? ms : null;
}

export const addDays = (day: string, n: number) => dayOf((dayStart(day) as number) + n * DAY_MS);

/** A Practice card set as published on Solana (`CardSet` account). */
export interface PracticeSet {
  setId: number;
  /** Merkle root, 32 bytes hex. */
  root: string;
  leafCount: number;
  /** `CardSet.published_at`, unix seconds. */
  publishedAt: number;
  /** Rule version code in the meta hash (`R6v1` = 2, see src/data/rules.ts). */
  ruleCode: number;
  ruleVersion: string;
}

/** Everything a card may show before the reveal: the leak-checked T0+24h features. */
export interface SafeCard {
  leafIndex: number;
  features: CardFeatures;
  /**
   * The card's sources as `publicSources()` gives them before the reveal (part, endpoint template,
   * window in words, provider): never the request paths, which name the pool and date the launch.
   */
  sources?: PublicSource[];
}

/** Shown only after the day closes (CLAUDE.md rule 4). */
export interface RevealedCard {
  leafIndex: number;
  outcome: 0 | 1; // 0 = RUN, 1 = RUG
  name: string;
  symbol: string;
  mint: string;
  pool: string;
  /** Pool creation (T0), unix seconds. */
  launchedAt: number;
  coingeckoCoinId: string | null;
  snapshotSha256: string;
  metaHash: string;
  salt: string;
  leafHash: string;
  proof: string[];
}

/**
 * The data behind the Daily Challenge. `card` must only return card-safe data; `reveal` is only
 * called for a day that has closed.
 */
export interface DailySource {
  /** The Practice set that serves the Daily Challenge, or null when none is published. */
  set(): Promise<PracticeSet | null>;
  card(setId: number, leafIndex: number): Promise<SafeCard | null>;
  reveal(setId: number, leafIndex: number): Promise<RevealedCard | null>;
}

/** What the program holds for a set, read from devnet. */
export interface OnchainSet {
  address: string;
  root: string;
  leafCount: number;
  publishedAt: number;
  kind: "Practice" | "Quick" | "Royale";
}

export interface OnchainReader {
  cardSet(setId: number): Promise<OnchainSet | null>;
}

/** Used until a set is published and wired: the Blink then says there is no challenge today. */
export const noDailySource: DailySource = {
  set: async () => null,
  card: async () => null,
  reveal: async () => null,
};

/** First day of the challenge: the UTC day after the set was published. */
export const challengeStart = (s: PracticeSet) => addDays(dayOf(s.publishedAt * 1000), 1);

const u32le = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

/** Leaf indices in daily play order, derived from the root only. */
export function dailyOrder(rootHex: string, leafCount: number): number[] {
  const root = Buffer.from(rootHex, "hex");
  const key = (i: number) =>
    createHash("sha256")
      .update(Buffer.from("beagly:daily:v1"))
      .update(root)
      .update(u32le(i))
      .digest("hex");
  return Array.from({ length: leafCount }, (_, i) => ({ i, k: key(i) }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i))
    .map((x) => x.i);
}

export interface DailyPick {
  day: string;
  /** 1-based number of the challenge since the set started. */
  number: number;
  leafIndex: number;
}

/** Last day of the challenge: day `leafCount - 1`, after which every card has been played. */
export const challengeEnd = (s: PracticeSet) => addDays(challengeStart(s), s.leafCount - 1);

/**
 * The card of `day`, or null before the challenge starts and after the set is exhausted. Never
 * wraps around: day k + leafCount replaying the card of day k would replay a revealed answer.
 */
export function dailyPick(s: PracticeSet, day: string): DailyPick | null {
  const start = dayStart(challengeStart(s));
  const at = dayStart(day);
  if (start === null || at === null || at < start || s.leafCount < 1) return null;
  const k = Math.round((at - start) / DAY_MS);
  if (k >= s.leafCount) return null;
  const order = dailyOrder(s.root, s.leafCount);
  return { day, number: k + 1, leafIndex: order[k] as number };
}

/** Disguise shown instead of the name: "Token #4821", stable for a day and set. */
export function disguise(s: PracticeSet, day: string): number {
  const h = createHash("sha256").update(`beagly:disguise:v1|${s.root}|${day}`).digest();
  return 1000 + (h.readUInt32LE(0) % 9000);
}
