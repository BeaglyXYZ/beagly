// The session key: a browser keypair registered onchain (set_session) that may only place
// predictions from the player's internal balance, until its expiry. It never withdraws.
// Its 32 private bytes stay in this browser's localStorage, one entry per wallet; they are never
// sent anywhere. A key is "pending" until the chain shows it as the account's session key.

import { createSessionKey, MAX_SESSION_SECS, restoreSessionKey } from "@beagly/client";
import type { Address, KeyPairSigner } from "@solana/kit";

/** How long a new session lasts: 6 days, inside the backend's now + 60 s .. now + 7 days window. */
export const SESSION_SECS = 6n * 24n * 3600n;
/** Most the session key may stake in total before it must be renewed: 1,000 tUSDC. */
export const SESSION_LIMIT = 1_000_000_000n;

interface Stored {
  /** base64 of the 32-byte Ed25519 private key. */
  secret: string;
  address: string;
  expiry: number;
}

const key = (wallet: string, slot: "active" | "pending") => `beagly:session:v1:${slot}:${wallet}`;

const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function read(wallet: string, slot: "active" | "pending"): Stored | null {
  try {
    const raw = localStorage.getItem(key(wallet, slot));
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

export interface NewSession {
  signer: KeyPairSigner;
  expiry: bigint;
}

/**
 * A fresh session key for `wallet`, kept as "pending" until the chain confirms it, so a failed
 * deposit never replaces a session that still works.
 */
export async function newSession(wallet: string, nowSecs: number): Promise<NewSession> {
  const { signer, privateKey } = await createSessionKey();
  const secs = SESSION_SECS < MAX_SESSION_SECS ? SESSION_SECS : MAX_SESSION_SECS;
  const expiry = BigInt(nowSecs) + secs;
  const stored: Stored = {
    secret: toB64(privateKey),
    address: signer.address,
    expiry: Number(expiry),
  };
  localStorage.setItem(key(wallet, "pending"), JSON.stringify(stored));
  return { signer, expiry };
}

/**
 * The session signer this browser holds for `wallet` that matches the onchain
 * `PlayerAccount.sessionKey`, or null. A matching pending key is promoted to active.
 */
export async function sessionSigner(
  wallet: string,
  onchainKey: Address | null,
): Promise<KeyPairSigner | null> {
  if (!onchainKey) return null;
  for (const slot of ["active", "pending"] as const) {
    const s = read(wallet, slot);
    if (s?.address !== onchainKey) continue;
    if (slot === "pending") {
      localStorage.setItem(key(wallet, "active"), JSON.stringify(s));
      localStorage.removeItem(key(wallet, "pending"));
    }
    return restoreSessionKey(fromB64(s.secret));
  }
  return null;
}

/** Forgets every session key of `wallet` in this browser (the onchain session stays until expiry). */
export function forgetSession(wallet: string) {
  localStorage.removeItem(key(wallet, "active"));
  localStorage.removeItem(key(wallet, "pending"));
}
