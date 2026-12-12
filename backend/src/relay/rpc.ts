import {
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  isSolanaError,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
} from "@solana/kit";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createRetryingRpc(url: string, tries = 6) {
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
