// Relayer routes of the backend (docs/design/api-contract.md "Relayer", "Sponsored deposit").
// relayInfo / faucet / faucetStatus / reveal live in src/lib/api.ts.

import type {
  DealResponse,
  RelayDealResponse,
  RelayDepositResponse,
  RelayPredictResponse,
  RevealResponse,
} from "@beagly/shared";
import { ApiFailure, api, reveal } from "@/lib/api";

const post = <T>(path: string, tx: string) =>
  api<T>(path, { method: "POST", body: JSON.stringify({ tx }) });

export const relayDeposit = (tx: string) => post<RelayDepositResponse>("/v1/relay/deposit", tx);
export const relayDeal = (tx: string) => post<RelayDealResponse>("/v1/relay/quick/deal", tx);
export const relayPredict = (tx: string) => post<RelayPredictResponse>("/v1/relay/quick", tx);
export const quickDealCards = (deal: string) => api<DealResponse>(`/v1/quick/deal/${deal}`);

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
    priority_fee: "Your wallet set a network fee above what Beagly pays. Use Phantom instead.",
  };
  return hint[e.code] ? `${e.message} ${hint[e.code]}` : e.message;
}
