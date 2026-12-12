// Where live pools come from.
// 1. WebSocket `OnchainNewToken` (G4, Analyst plan and above; seen working on our key in
//    docs/research/coingecko-token-holders-wallet.md §6). We filter to `dex_new` and
//    `launchpad_graduated`: the PumpSwap pool a pump.fun token graduates into, and first pools on
//    regular DEXes. `launchpad_new` (≈0.5 events/s, 0.1 credit each) is not subscribed: bonding-curve
//    pools are not card venues.
// 2. The megafilter poll: the newest pools per live venue, created in the last few hours. Used to
//    fill the gap after a restart, and as the only source with `--source poll`.
import type { Ctx } from "../data/context.ts";
import { filterPage, MEGAFILTER, type MfResponse, mondayOf } from "../data/discover.ts";
import { MAJOR_TOKENS } from "../data/venues.ts";
import { LIVE_VENUES } from "./snapshot.ts";

export interface NewPool {
  pool_address: string;
  token_address: string;
  token_name: string | null;
  token_symbol: string | null;
  dex: string | null;
  t0: number;
  origin: "ws" | "poll";
  event_type: string;
  from_pool: string | null;
  source_endpoint: string;
}

export const WS_CHANNEL = "OnchainNewToken";
export const WS_EVENT_TYPES = ["dex_new", "launchpad_graduated"] as const;
export const WS_SOURCE = "wss:OnchainNewToken";
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** One stream message → a pool to record, or null (control messages, other networks, bad data). */
export function parseNewTokenEvent(raw: string): NewPool | null {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (m?.c !== "G4" || m.n !== "solana") return null;
  if (!(WS_EVENT_TYPES as readonly string[]).includes(m.ty as string)) return null;
  const pa = m.pa;
  const ta = m.ta;
  const t = m.t;
  if (typeof pa !== "string" || !BASE58.test(pa)) return null; // graduated, destination not known yet
  if (typeof ta !== "string" || !BASE58.test(ta) || MAJOR_TOKENS.has(ta)) return null;
  if (typeof t !== "number" || !Number.isInteger(t) || t < 1_600_000_000) return null;
  return {
    pool_address: pa,
    token_address: ta,
    token_name: typeof m.tn === "string" ? m.tn : null,
    token_symbol: typeof m.tsy === "string" ? m.tsy : null,
    dex: null,
    t0: t,
    origin: "ws",
    event_type: m.ty as string,
    from_pool: typeof m.fpa === "string" ? m.fpa : null,
    source_endpoint: WS_SOURCE,
  };
}

export const subscribeMessage = () =>
  JSON.stringify({ command: "subscribe", identifier: JSON.stringify({ channel: WS_CHANNEL }) });
export const filterMessage = () =>
  JSON.stringify({
    command: "message",
    identifier: JSON.stringify({ channel: WS_CHANNEL }),
    data: JSON.stringify({
      network_ids: ["solana"],
      event_types: [...WS_EVENT_TYPES],
      action: "set_filter",
    }),
  });

export interface StreamOptions {
  url: string;
  apiKey: string;
  onPool: (p: NewPool) => void | Promise<void>;
  log: (m: string) => void;
  /** For tests. Defaults to the global WebSocket (Node 22+). */
  WebSocketImpl?: typeof WebSocket;
  /** Reconnect backoff bounds, ms. */
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

/**
 * Keeps one WebSocket open with reconnects (exponential backoff). The key goes in the query string
 * as the docs show; the URL is never logged and error text is scrubbed of the key.
 * Returns a stop function.
 */
export function openNewTokenStream(o: StreamOptions): {
  stop: () => void;
  stats: () => StreamStats;
} {
  const WS = o.WebSocketImpl ?? globalThis.WebSocket;
  const scrub = (s: string) => s.split(o.apiKey).join("[redacted]");
  const stats: StreamStats = { connects: 0, messages: 0, pools: 0, lastEventAt: null };
  let ws: WebSocket | null = null;
  let stopped = false;
  let backoff = o.minBackoffMs ?? 1000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const connect = () => {
    if (stopped) return;
    const u = new URL(o.url);
    u.searchParams.set("x_cg_pro_api_key", o.apiKey);
    ws = new WS(u.toString());
    ws.onopen = () => {
      stats.connects++;
      backoff = o.minBackoffMs ?? 1000;
      ws?.send(subscribeMessage());
    };
    ws.onmessage = async (e) => {
      stats.messages++;
      const text = String(e.data);
      if (text.includes('"confirm_subscription"')) ws?.send(filterMessage());
      else if (/"code":\s*(4\d\d\d|1\d\d\d)/.test(text))
        o.log(`live ws: ${scrub(text.slice(0, 200))}`);
      const p = parseNewTokenEvent(text);
      if (!p) return;
      stats.pools++;
      stats.lastEventAt = p.t0;
      try {
        await o.onPool(p);
      } catch (err) {
        o.log(`live ws: could not register ${p.pool_address}: ${scrub(String(err))}`);
      }
    };
    ws.onerror = (e) =>
      o.log(`live ws error: ${scrub(String((e as { message?: string }).message ?? e.type))}`);
    ws.onclose = (e) => {
      if (stopped) return;
      o.log(`live ws closed (${e.code}); reconnecting in ${Math.round(backoff / 1000)} s`);
      timer = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, o.maxBackoffMs ?? 60_000);
    };
  };
  connect();
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      ws?.close();
    },
    stats: () => ({ ...stats }),
  };
}

export interface StreamStats {
  connects: number;
  messages: number;
  pools: number;
  lastEventAt: number | null;
}

/**
 * Newest pools per live venue created in the last `hours` hours (megafilter page 1: 20 per venue,
 * age and DEX filters only, because every metric filter uses today's values). One call per venue.
 */
export async function pollNewPools(ctx: Ctx, nowMs: number, hours: number): Promise<NewPool[]> {
  const out: NewPool[] = [];
  const w = { start: nowMs - hours * 3600_000, end: nowMs + 60_000, week: mondayOf(nowMs) };
  for (const dex of LIVE_VENUES) {
    const r = await ctx.cg.request<MfResponse>({
      task: "live_poll",
      endpoint: MEGAFILTER,
      query: {
        networks: "solana",
        dexes: dex,
        pool_created_hour_min: 0,
        pool_created_hour_max: Math.max(1, Math.ceil(hours)),
        sort: "pool_created_at_desc",
        include: "base_token,quote_token,dex",
        page: 1,
      },
    });
    if (!r.ok || !r.data) continue;
    for (const p of filterPage(r.data, w, r.fetchedAt).kept)
      out.push({
        pool_address: p.pool_address,
        token_address: p.base_token,
        token_name: p.pool_name,
        token_symbol: p.base_symbol,
        dex: p.dex,
        t0: Math.floor(Date.parse(p.pool_created_at) / 1000),
        origin: "poll",
        event_type: "megafilter",
        from_pool: null,
        source_endpoint: r.path,
      });
  }
  return out;
}
