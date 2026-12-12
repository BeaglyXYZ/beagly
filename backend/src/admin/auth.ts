import { randomBytes } from "node:crypto";
import {
  type Address,
  address,
  getBase58Encoder,
  getPublicKeyFromAddress,
  type SignatureBytes,
  verifySignature,
} from "@solana/kit";

export class AdminAuthError extends Error {
  readonly status: 400 | 401 | 403 | 429;
  readonly code: string;
  constructor(status: 400 | 401 | 403 | 429, code: string, message: string) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

export interface AdminAuthDeps {
  domain: string;
  uri: string;
  isAdmin: (wallet: Address) => Promise<boolean>;
  now?: () => number;
  challengeTtlSecs?: number;
  sessionTtlSecs?: number;
}

const iso = (s: number) => new Date(s * 1000).toISOString();

export function siwsMessage(o: {
  domain: string;
  uri: string;
  wallet: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}) {
  return [
    `${o.domain} wants you to sign in with your Solana account:`,
    o.wallet,
    "",
    "Sign in to the Beagly admin. This signature does not move funds.",
    "",
    `URI: ${o.uri}`,
    "Version: 1",
    "Chain ID: devnet",
    `Nonce: ${o.nonce}`,
    `Issued At: ${iso(o.issuedAt)}`,
    `Expiration Time: ${iso(o.expiresAt)}`,
  ].join("\n");
}

export function createAdminAuth(deps: AdminAuthDeps) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const challengeTtl = deps.challengeTtlSecs ?? 300;
  const sessionTtl = deps.sessionTtlSecs ?? 12 * 3600;
  const challenges = new Map<string, { wallet: string; message: string; expiresAt: number }>();
  const sessions = new Map<string, { wallet: Address; expiresAt: number }>();

  const sweep = () => {
    const t = now();
    for (const [k, v] of challenges) if (v.expiresAt <= t) challenges.delete(k);
    for (const [k, v] of sessions) if (v.expiresAt <= t) sessions.delete(k);
  };

  const parse = (wallet: string): Address => {
    try {
      return address(wallet);
    } catch {
      throw new AdminAuthError(400, "bad_wallet", "That is not a Solana address.");
    }
  };

  async function challenge(wallet: string) {
    const w = parse(wallet);
    if (!(await deps.isAdmin(w)))
      throw new AdminAuthError(403, "not_admin", "This wallet is not on the admin list.");
    if (challenges.size > 1_000) sweep();
    if (challenges.size > 1_000)
      throw new AdminAuthError(429, "rate_limited", "Too many sign-in attempts. Try later.");
    const nonce = randomBytes(16).toString("hex");
    const issuedAt = now();
    const expiresAt = issuedAt + challengeTtl;
    const message = siwsMessage({
      domain: deps.domain,
      uri: deps.uri,
      wallet: w,
      nonce,
      issuedAt,
      expiresAt,
    });
    challenges.set(nonce, { wallet: w, message, expiresAt });
    return { message, nonce, expiresAt };
  }

  async function verify(wallet: string, message: string, signature: string) {
    const w = parse(wallet);
    const nonce = /^Nonce: ([0-9a-f]{32})$/m.exec(message)?.[1] ?? "";
    const c = challenges.get(nonce);
    if (!c || c.wallet !== w || c.message !== message || c.expiresAt <= now())
      throw new AdminAuthError(401, "bad_challenge", "Ask for a new sign-in message.");
    let sig: Uint8Array;
    try {
      sig = new Uint8Array(getBase58Encoder().encode(signature));
    } catch {
      throw new AdminAuthError(401, "bad_signature", "The signature is not valid.");
    }
    const ok =
      sig.length === 64 &&
      (await verifySignature(
        await getPublicKeyFromAddress(w),
        sig as SignatureBytes,
        new TextEncoder().encode(message),
      ));
    if (!ok) throw new AdminAuthError(401, "bad_signature", "The signature is not valid.");
    challenges.delete(nonce);
    if (!(await deps.isAdmin(w)))
      throw new AdminAuthError(403, "not_admin", "This wallet is not on the admin list.");
    if (sessions.size > 10_000) sweep();
    const token = randomBytes(32).toString("hex");
    const expiresAt = now() + sessionTtl;
    sessions.set(token, { wallet: w, expiresAt });
    return { token, wallet: w, expiresAt };
  }

  async function session(token: string): Promise<Address | null> {
    const s = sessions.get(token);
    if (!s) return null;
    if (s.expiresAt <= now()) {
      sessions.delete(token);
      return null;
    }
    return (await deps.isAdmin(s.wallet)) ? s.wallet : null;
  }

  return { challenge, verify, session };
}

export type AdminAuth = ReturnType<typeof createAdminAuth>;
