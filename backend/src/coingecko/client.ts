import { env } from "../env.ts";

// The only code that calls CoinGecko. The key stays on the server; the frontend never sees it.
// Analyst plan: 500 RPM, 500k calls/month, 1 credit per successful call (4xx is free but still
// counts toward the rate limit). Findings: docs/research/coingecko-onchain-market.md.
export class CoinGeckoError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
  ) {
    super(`CoinGecko ${status} on ${path}`);
  }
}

let callsThisProcess = 0;
export const coingeckoCallCount = () => callsThisProcess;

export async function cg<T>(
  path: string,
  params: Record<string, string | number> = {},
): Promise<T> {
  const url = new URL(env.COINGECKO_BASE_URL + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  callsThisProcess++;
  const res = await fetch(url, {
    headers: { accept: "application/json", "x-cg-pro-api-key": env.COINGECKO_API_KEY },
  });
  if (!res.ok) throw new CoinGeckoError(res.status, path);
  return (await res.json()) as T;
}
