// The admin API (backend/src/admin/, docs/design/api-contract.md "Admin (#25)").
// Sign-in: challenge → the wallet signs the message (`solana:signMessage`) → verify → a 12 h token
// kept in sessionStorage (this tab only). Actions: the backend prepares an unsigned tx with the
// admin as fee payer, the admin's wallet signs and sends it, then the backend confirms it onchain.

import type {
  AdminChallengeResponse,
  AdminConfirmResponse,
  AdminPrepareResponse,
  AdminSessionResponse,
} from "@beagly/shared";
import {
  type CompiledTransactionMessage,
  type CompiledTransactionMessageWithLifetime,
  decompileTransactionMessage,
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Signature,
  type TransactionSigner,
} from "@solana/kit";
import { ApiFailure, api } from "@/lib/api";
import { getWalletClient, sendWithWallet } from "@/lib/solana";
import { MOCK_TOKEN, mockReads } from "./mock";
import type {
  AdminAction,
  AdminLogEntry,
  AdminOverview,
  AdminPlayer,
  AdminRoom,
  AdminSet,
} from "./types";

export interface AdminSession {
  token: string;
  wallet: string;
  expiresAt: number;
}

const KEY = "beagly:admin-session";

/** The stored session for `wallet`, or null (none, expired, or another wallet's). */
export function loadSession(wallet: string): AdminSession | null {
  if (typeof window === "undefined") return null;
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as AdminSession | null;
    if (!s || s.wallet !== wallet || s.expiresAt * 1000 <= Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}

export function forgetSession() {
  if (typeof window !== "undefined") sessionStorage.removeItem(KEY);
}

const post = <T>(path: string, data: unknown, token?: string) =>
  api<T>(path, {
    method: "POST",
    body: JSON.stringify(data),
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  });

/** Plain-language text for the admin's errors (the backend's message, plus a hint). */
export function adminErrorText(e: unknown): string {
  if (e instanceof ApiFailure) {
    if (e.code === "not_admin")
      return "This wallet is not an admin. Connect the Config authority or a wallet on the admin list.";
    if (e.code === "unauthorized") return "Your admin sign-in ended. Sign in again.";
    if (e.code === "authority_only")
      return "Only the Config authority wallet can do this. Connect that wallet and sign in again.";
    return e.message;
  }
  const msg = (e as Error)?.message ?? String(e);
  if (/reject|denied|cancel/i.test(msg)) return "You cancelled the request in your wallet.";
  return msg;
}

/** Challenge → wallet signs the message → verify. Stores and returns the session. */
export async function signIn(wallet: string): Promise<AdminSession> {
  const client = getWalletClient();
  if (!client) throw new Error("Wallets load in the browser only.");
  const { message } = await post<AdminChallengeResponse>("/v1/admin/auth/challenge", { wallet });
  let sig: Uint8Array;
  try {
    sig = new Uint8Array(await client.wallet.signMessage(new TextEncoder().encode(message)));
  } catch (e) {
    const m = (e as Error)?.message ?? "";
    if (/signMessage|not support/i.test(m) && !/reject|denied|cancel/i.test(m))
      throw new Error("This wallet cannot sign messages. Use Phantom, Solflare or Backpack.");
    throw e;
  }
  const signature = getBase58Decoder().decode(sig);
  const s = await post<AdminSessionResponse>("/v1/admin/auth/verify", {
    wallet,
    message,
    signature,
  });
  const session = { token: s.token, wallet: s.wallet, expiresAt: s.expiresAt };
  sessionStorage.setItem(KEY, JSON.stringify(session));
  return session;
}

export async function signOut(token: string) {
  forgetSession();
  if (token === MOCK_TOKEN) return;
  await post("/v1/admin/auth/logout", {}, token).catch(() => undefined);
}

const get = <T>(token: string, path: string) =>
  api<T>(path, { headers: { authorization: `Bearer ${token}` } });

// The mock session (dev only, /admin?mock=1) reads made-up data from ./mock instead.
export const adminReads = {
  overview: (t: string) =>
    t === MOCK_TOKEN ? mockReads.overview() : get<AdminOverview>(t, "/v1/admin/overview"),
  rooms: (t: string) =>
    t === MOCK_TOKEN ? mockReads.rooms() : get<{ rooms: AdminRoom[] }>(t, "/v1/admin/rooms"),
  sets: (t: string) =>
    t === MOCK_TOKEN ? mockReads.sets() : get<{ sets: AdminSet[] }>(t, "/v1/admin/sets"),
  players: (t: string, limit: number, offset: number) =>
    t === MOCK_TOKEN
      ? mockReads.players(limit, offset)
      : get<{ total: number; players: AdminPlayer[] }>(
          t,
          `/v1/admin/players?limit=${limit}&offset=${offset}`,
        ),
  log: (t: string, limit = 100) =>
    t === MOCK_TOKEN
      ? mockReads.log()
      : get<{ entries: AdminLogEntry[] }>(t, `/v1/admin/log?limit=${limit}`),
};

export type ActionStep = "preparing" | "signing" | "confirming";

export interface ActionResult {
  id: number;
  status: AdminConfirmResponse["status"];
  signature: Signature;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Prepare → sign and send with the admin's wallet → confirm. The instructions come byte for byte
 * from the prepared tx; the wallet's tx gets a fresh blockhash so a slow wallet popup cannot
 * make the prepared one expire. The backend checks the instructions, the signer and the slot.
 */
export async function runAction(
  token: string,
  signer: TransactionSigner,
  action: AdminAction,
  params: unknown,
  onStep: (s: ActionStep) => void = () => {},
): Promise<ActionResult> {
  onStep("preparing");
  const prepared = await post<AdminPrepareResponse>(
    `/v1/admin/actions/${action}`,
    { params },
    token,
  );
  if (!prepared.simulation.ok)
    throw new Error(
      `Solana rejected this in a test run (${prepared.simulation.error}). Nothing was sent.`,
    );
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(prepared.tx));
  const compiled = getCompiledTransactionMessageDecoder().decode(
    tx.messageBytes,
  ) as CompiledTransactionMessage & CompiledTransactionMessageWithLifetime;
  const message = decompileTransactionMessage(compiled);
  if (message.feePayer.address !== signer.address)
    throw new Error("The prepared transaction is for another wallet. Sign in again.");

  onStep("signing");
  const signature = await sendWithWallet(signer, [...message.instructions]);

  onStep("confirming");
  for (let i = 0; ; i++) {
    try {
      const r = await post<AdminConfirmResponse>(
        `/v1/admin/actions/${prepared.id}/confirm`,
        { signature },
        token,
      );
      return { id: r.id, status: r.status, signature };
    } catch (e) {
      if (e instanceof ApiFailure && e.code === "not_found" && i < 10) {
        await sleep(2000);
        continue;
      }
      throw Object.assign(e as Error, { signature });
    }
  }
}

// ---------- tUSDC amounts (6 decimals) ----------

/** "1.5" → "1500000". Null when it is not a non-negative amount with at most 6 decimals. */
export function toBase(amount: string): string | null {
  const m = /^(\d{1,13})(?:\.(\d{0,6}))?$/.exec(amount.trim());
  if (!m) return null;
  return (BigInt(m[1] as string) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"))).toString();
}

/** "1500000" → "1.5" (for prefilling a form). */
export function fromBase(base: string | null | undefined): string {
  if (base == null || !/^\d+$/.test(base)) return "";
  const b = BigInt(base);
  const frac = (b % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${b / 1_000_000n}${frac ? `.${frac}` : ""}`;
}
