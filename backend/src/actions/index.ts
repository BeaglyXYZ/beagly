// Daily Challenge Blink, wired for the server. Mount with one line in src/index.ts:
//   app.route("/", dailyActions({ ... }));
// Until a Practice set is published on devnet and a DailySource reads it, the Blink answers
// "no challenge today" (noDailySource). See backend/CLAUDE.md "Daily Challenge Blink".
import type { Hono } from "hono";
import { rpcBlockhash, rpcCardSetReader } from "./onchain.ts";
import { actionsApp, type SponsorConfig } from "./routes.ts";
import { type DailySource, noDailySource } from "./source.ts";

export interface DailyActionsConfig {
  rpcUrl: string;
  programId?: string;
  /** Public https base URL of this API; icons must be absolute. */
  publicUrl?: string;
  /** frontend/app origin; the Blink links to `${appUrl}/daily?day=YYYY-MM-DD`. */
  appUrl: string;
  source?: DailySource;
  /** The relayer pays pick fees (players need no SOL). Omit: the player pays. */
  sponsor?: SponsorConfig;
}

export const dailyActions = (c: DailyActionsConfig): Hono =>
  actionsApp({
    source: c.source ?? noDailySource,
    onchain: rpcCardSetReader(c.rpcUrl, c.programId),
    blockhash: rpcBlockhash(c.rpcUrl),
    publicUrl: c.publicUrl,
    appUrl: c.appUrl,
    ...(c.sponsor ? { sponsor: c.sponsor } : {}),
  });
