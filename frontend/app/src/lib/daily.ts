// The Daily Challenge (issue #37): one card a day, the same for everyone. Served by the backend's
// Solana Actions routes (backend/src/actions/routes.ts), read here like plain REST (CORS *).
// - GET  /api/actions/daily                today's card (title, the card image) or `disabled`
// - POST /api/actions/daily?side&day        the pick: a devnet memo tx for the player's wallet,
//                                           fee paid by the relayer when the backend sponsors it
// - GET  /api/actions/daily/reveal?day      a closed day's answer, identity, proof and check
// Picks close at 23:58 UTC; the answer opens at 00:00 UTC the next day.

import type { Attribution, DisguisedCard } from "@beagly/shared";
import {
  type CompiledTransactionMessage,
  type CompiledTransactionMessageWithLifetime,
  decompileTransactionMessage,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  type Signature,
  type Transaction,
  type TransactionSigner,
} from "@solana/kit";
import { API_URL } from "./env";
import { confirm, rpc, sendWithWallet } from "./solana";

export type DailySide = "RUG" | "RUN";

/** Today's card, or the reason there is none (`disabled` with a message). */
export interface DailyCard {
  title: string;
  description: string;
  /** The card as an image (1080 × 1080), drawn by the backend from the T0+24h snapshot. */
  icon: string;
  disabled?: boolean;
  error?: { message: string };
  /**
   * The card as data (same builder and leak guard as the deal route), so the app draws it with
   * its own card component. Sent while a challenge is open; without it the image above is used.
   */
  card?: DisguisedCard;
}

export interface DailyReveal {
  day: string;
  number: number;
  outcome: DailySide;
  ruleVersion: string;
  rule: string;
  token: {
    name: string;
    symbol: string;
    mint: string;
    pool: string;
    launchedAt: string;
    coingeckoCoinId: string | null;
  };
  links: { geckoterminalToken: string; geckoterminalPool: string; coingecko: string | null };
  verification: {
    leafMatches: boolean;
    rootMatches: boolean;
    recomputedRoot: string;
    publishedRoot: string;
    /** Null when the server has no devnet check configured. */
    onchain: { address: string; root: string; matches: boolean } | null;
  };
  attribution: Attribution;
}

/** A failed Actions call: the routes answer `{ message }`, not the /v1 error shape. */
export class DailyFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
    });
  } catch {
    throw new DailyFailure(0, "Can't reach Beagly right now. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok)
    throw new DailyFailure(
      res.status,
      (body as { message?: string } | null)?.message ?? "Something went wrong.",
    );
  return body as T;
}

export const dailyCard = () => call<DailyCard>("/api/actions/daily");

export const dailyReveal = async (day: string) =>
  (await call<{ reveal: DailyReveal }>(`/api/actions/daily/reveal?day=${day}`)).reveal;

/**
 * Records the pick: the backend builds the memo tx, the wallet signs and sends it (the player pays
 * the devnet network fee). The tx is rebuilt from its instructions with a fresh blockhash, after
 * checking it is for this wallet, as the admin actions do.
 */
/** The pick was a player-paid tx and the wallet has too little SOL for its network fee. */
export class NeedsSol extends Error {
  constructor() {
    super("Your wallet needs a little devnet SOL for the network fee.");
  }
}

/** Below this the wallet can't pay the memo's network fee (5000 lamports, with room to spare). */
const MIN_LAMPORTS = 10_000n;

/**
 * Records the pick. The backend builds the memo tx in one of two shapes:
 * - sponsored: the relayer is the fee payer and has signed already; the wallet co-signs these
 *   exact bytes (nothing rebuilt, or the relayer's signature breaks) and the app sends it
 * - player-paid: the wallet is the fee payer, so the app sends it like any wallet tx
 */
export async function sendDailyPick(
  signer: TransactionSigner,
  day: string,
  side: DailySide,
  lamports: bigint | null,
): Promise<Signature> {
  const { transaction } = await call<{ transaction: string }>(
    `/api/actions/daily?side=${side.toLowerCase()}&day=${day}`,
    { method: "POST", body: JSON.stringify({ account: signer.address }) },
  );
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(transaction));
  const message = decompileTransactionMessage(
    getCompiledTransactionMessageDecoder().decode(tx.messageBytes) as CompiledTransactionMessage &
      CompiledTransactionMessageWithLifetime,
  );
  if (!(signer.address in tx.signatures))
    throw new Error("This pick was prepared for another wallet. Try again.");
  if (message.feePayer.address === signer.address) {
    if (lamports !== null && lamports < MIN_LAMPORTS) throw new NeedsSol();
    return sendWithWallet(signer, [...message.instructions]);
  }

  const signed = await cosign(signer, tx);
  const signature = getSignatureFromTransaction(signed);
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  await confirm(signature);
  return signature;
}

/** The wallet adds its signature to a tx someone else built, without changing it. */
async function cosign(signer: TransactionSigner, tx: Transaction): Promise<Transaction> {
  let signed: Transaction;
  if ("signTransactions" in signer) {
    const [sigs] = await signer.signTransactions([tx as never]);
    signed = { ...tx, signatures: { ...tx.signatures, ...sigs } };
  } else if ("modifyAndSignTransactions" in signer) {
    [signed] = (await signer.modifyAndSignTransactions([tx as never])) as readonly Transaction[];
  } else {
    throw new Error("This wallet can't sign the pick. Try another wallet.");
  }
  const bytes = (b: ArrayLike<number>) => Array.from(b).join();
  if (bytes(signed.messageBytes) !== bytes(tx.messageBytes))
    throw new Error("Your wallet changed the pick. Try again or use another wallet.");
  if (!signed.signatures[signer.address])
    throw new Error("Your wallet did not sign the pick. Try again.");
  return signed;
}

// ---------- the player's own picks, kept in this browser ----------

export interface SavedPick {
  side: DailySide;
  signature: string;
}

const pickKey = (wallet: string, day: string) => `beagly:daily:v1:${wallet}:${day}`;

export function readPick(wallet: string, day: string): SavedPick | null {
  try {
    return JSON.parse(localStorage.getItem(pickKey(wallet, day)) ?? "null");
  } catch {
    return null;
  }
}

export function savePick(wallet: string, day: string, pick: SavedPick) {
  try {
    localStorage.setItem(pickKey(wallet, day), JSON.stringify(pick));
  } catch {
    // Private mode: the pick is still on Solana, only this reminder is lost.
  }
}

// ---------- days (UTC) ----------

const DAY_MS = 86_400_000;

/** YYYY-MM-DD in UTC. */
export const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) =>
  utcDay(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);
/** Picks for `day` close at 23:58 UTC. */
export const closesAt = (day: string) => Date.parse(`${day}T23:58:00Z`);
/** The answer for `day` opens at 00:00 UTC the next day. */
export const opensAt = (day: string) => Date.parse(`${day}T00:00:00Z`) + DAY_MS;
export const isDay = (s: string | null): s is string =>
  !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** "5h 12m", "12m", "under a minute". */
export function until(ms: number, now = Date.now()) {
  const m = Math.max(0, Math.floor((ms - now) / 60_000));
  if (m < 1) return "under a minute";
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

/** The local time of a moment, e.g. "07:00". */
export const localTime = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
