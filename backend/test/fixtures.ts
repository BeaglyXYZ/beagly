// Recorded CoinGecko onchain responses (no key, no network), copied from
// docs/research/samples/onchain-market/ (trimmed there: trades pages hold 5 trades each).
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const fixture = <T = any>(name: string): T =>
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", name), "utf8")) as T;
