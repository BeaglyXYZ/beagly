// Relayer routes of the backend (docs/design/api-contract.md "Relayer", "Sponsored deposit").
// relayInfo / faucet / faucetStatus / reveal live in src/lib/api.ts.

import type {
  DealResponse,
  RelayDealResponse,
  RelayDepositResponse,
  RelayPredictResponse,
  RelaySessionResponse,
  RelayWithdrawResponse,
  RevealResponse,
} from "@beagly/shared";
import { type Address, address, type Signature, type TransactionSigner } from "@solana/kit";
import { ApiFailure, api, relayInfo, reveal } from "@/lib/api";
import {
  buildSessionTx,
  buildWithdrawTx,
  canPartiallySign,
  setSessionWithWallet,
  withdraw,
} from "./tx";

const post = <T>(path: string, tx: string) =>
  api<T>(path, { method: "POST", body: JSON.stringify({ tx }) });

export const relayDeposit = (tx: string) => post<RelayDepositResponse>("/v1/relay/deposit", tx);
export const relayDeal = (tx: string) => post<RelayDealResponse>("/v1/relay/quick/deal", tx);
export const relayPredict = (tx: string) => post<RelayPredictResponse>("/v1/relay/quick", tx);
export const relaySession = (tx: string) => post<RelaySessionResponse>("/v1/relay/session", tx);
export const relayWithdraw = (tx: string) => post<RelayWithdrawResponse>("/v1/relay/withdraw", tx);
export const quickDealCards = (deal: string) => api<DealResponse>(`/v1/quick/deal/${deal}`);

/** Sponsor limits: the relayer would pay another day, so the wallet pays instead (needs SOL). */
const OVER_LIMIT = new Set(["wallet_limit", "ip_limit", "daily_cap"]);

let relayerAddr: Promise<Address> | null = null;
const relayer = () => {
  relayerAddr ??= relayInfo()
    .then((r) => address(r.relayer))
    .catch((e) => {
      relayerAddr = null;
      throw e;
    });
  return relayerAddr;
};

/**
 * Sends through the relayer (Beagly pays the fee, no SOL needed). When the sponsor limits for
 * today are used up, or the wallet cannot sign without sending, the wallet pays instead.
 */
async function sponsoredOr(
  wallet: TransactionSigner,
  sponsored: (relayer: Address) => Promise<{ signature: string }>,
  walletPays: () => Promise<Signature>,
): Promise<Signature> {
  if (!canPartiallySign(wallet)) return walletPays();
  try {
    return (await sponsored(await relayer())).signature as Signature;
  } catch (e) {
    if (e instanceof ApiFailure && OVER_LIMIT.has(e.code)) return walletPays();
    throw e;
  }
}

/** Renews the session key with `set_session` alone; Beagly pays the fee. */
export const renewSession = (wallet: TransactionSigner, sessionKey: Address, expiry: bigint) =>
  sponsoredOr(
    wallet,
    async (r) => relaySession(await buildSessionTx(wallet, r, sessionKey, expiry)),
    () => setSessionWithWallet(wallet, sessionKey, expiry),
  );

/** Withdraws tUSDC to the wallet's own tUSDC account; Beagly pays the fee. */
export const withdrawToWallet = (wallet: TransactionSigner, amount: bigint) =>
  sponsoredOr(
    wallet,
    async (r) => relayWithdraw(await buildWithdrawTx(wallet, r, amount)),
    () => withdraw(wallet, amount),
  );

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The reveal of a Quick card, retried on `403 not_revealed` while the settle tx confirms
 * (up to about `tries` × 0.8 s).
 */
export async function revealWhenSettled(
  setId: number,
  leafIndex: number,
  tries = 10,
): Promise<RevealResponse> {
  for (let i = 0; ; i++) {
    try {
      return await reveal(setId, leafIndex);
    } catch (e) {
      if (!(e instanceof ApiFailure) || e.code !== "not_revealed" || i >= tries - 1) throw e;
      await sleep(800);
    }
  }
}

/** Plain-language text for an error, with a hint for codes the player can act on. */
export function errorText(e: unknown): string {
  if (!(e instanceof ApiFailure)) {
    const msg = (e as Error)?.message ?? String(e);
    if (/reject|denied|cancel/i.test(msg)) return "You cancelled the request in your wallet.";
    return msg;
  }
  const hint: Record<string, string> = {
    no_tusdc: "Use “Get test tUSDC” first.",
    already_sponsored: "Beagly already paid to open your account once. Deposit needs SOL now.",
    bad_session: "Your device clock may be off. Check it and try again.",
    last_deal_unplayed: "Make a prediction on a card of your last deal first.",
    no_token_account:
      "Your wallet has no tUSDC account yet. Use “Get test tUSDC” once, then try again.",
    priority_fee: "Your wallet set a network fee above what Beagly pays. Use Phantom instead.",
  };
  return hint[e.code] ? `${e.message} ${hint[e.code]}` : e.message;
}
