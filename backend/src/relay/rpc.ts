import {
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  isSolanaError,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
} from "@solana/kit";
import type { Context } from "hono";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** True when the RPC refused the call with HTTP 429 (Solana error #8100002), at any `cause` depth. */
export function isRpcBusy(e: unknown): boolean {
  for (let x = e, depth = 0; x && depth < 5; x = (x as { cause?: unknown }).cause, depth++)
    if (isSolanaError(x, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR) && x.context.statusCode === 429)
      return true;
  return false;
}

export const RPC_BUSY_RETRY_AFTER_SECS = 5;

/** 503 `rpc_busy` with Retry-After, for a request the upstream RPC rate-limited. */
export function rpcBusyResponse(c: Context) {
  c.header("Retry-After", String(RPC_BUSY_RETRY_AFTER_SECS));
  return c.json(
    {
      error: {
        code: "rpc_busy",
        message: "The Solana RPC is busy. Try again in a few seconds.",
      },
    },
    503,
  );
}

/**
 * Delay before the next run of a polling loop: the normal interval, or after `busy` rate-limited
 * runs in a row, the interval doubled per run up to `maxMs` (never below the interval).
 */
export function backoffMs(intervalMs: number, busy: number, maxMs = 30_000): number {
  if (busy <= 0) return intervalMs;
  return Math.max(intervalMs, Math.min(maxMs, intervalMs * 2 ** busy));
}

/**
 * RPC whose transport retries 429 and 5xx a few times (300 ms × 2^n). `tries` bounds the wait
 * inside one call: 3 tries wait at most 1.8 s, so a rate-limited request fails fast and the caller
 * decides (503 `rpc_busy`, or a polling loop backs off).
 */
export function createRetryingRpc(url: string, tries = 3) {
  const base = createDefaultRpcTransport({ url });
  const transport = (async (...args: Parameters<typeof base>) => {
    for (let i = 1; ; i++) {
      try {
        return await base(...args);
      } catch (e) {
        const limited =
          isSolanaError(e, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR) &&
          (e.context.statusCode === 429 || e.context.statusCode >= 500);
        if (!limited || i >= tries) throw e;
        await sleep(300 * 2 ** i);
      }
    }
  }) as typeof base;
  return createSolanaRpcFromTransport(transport);
}
