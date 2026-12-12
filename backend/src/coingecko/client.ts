// The only code that calls CoinGecko. The key stays on the server; the frontend never sees it.
// Analyst plan: 500 RPM, 500k calls/month, 1 credit per successful call (4xx is free but still
// counts toward the rate limit). Findings: docs/research/coingecko-onchain-market.md.
//
// CoinGeckoClient adds what the dataset pipeline needs on top of a plain fetch:
// - a rate limiter (default 400 RPM, below the plan's 500) shared by every request, retries included;
// - a concurrency cap;
// - retries with backoff on 429, 5xx, network errors and timeouts (honours Retry-After);
// - a call budget that stops the process before it is exceeded;
// - a recorder hook that writes every attempt (endpoint, status, ms, credits) to dataset.api_calls.
// The key is only ever sent as a header. Error text is scrubbed of it before it is thrown or recorded.

export class CoinGeckoError extends Error {
  readonly status: number;
  readonly path: string;
  constructor(status: number, path: string, detail?: string) {
    super(`CoinGecko ${status} on ${path}${detail ? `: ${detail}` : ""}`);
    this.status = status;
    this.path = path;
  }
}

export class BudgetExceededError extends Error {
  constructor(limit: number) {
    super(`CoinGecko call budget reached (${limit} calls); stopping before the next call`);
  }
}

export interface CallRecord {
  task: string;
  endpoint: string;
  path: string;
  status: number;
  ms: number;
  credits: number;
  attempt: number;
  error: string | null;
}

export type CallRecorder = (r: CallRecord) => void | Promise<void>;

export type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Evenly spaced slots: at most `rpm` request starts in any 60 s window.
export class RateLimiter {
  readonly intervalMs: number;
  private next = 0;
  private readonly now: () => number;
  private readonly sleep: Sleep;
  constructor(rpm: number, now: () => number = Date.now, sleep: Sleep = realSleep) {
    if (!(rpm > 0)) throw new Error("rpm must be positive");
    this.intervalMs = 60_000 / rpm;
    this.now = now;
    this.sleep = sleep;
  }
  async acquire(): Promise<void> {
    const t = this.now();
    const slot = Math.max(t, this.next);
    this.next = slot + this.intervalMs;
    if (slot > t) await this.sleep(slot - t);
  }
}

class Semaphore {
  private active = 0;
  private readonly waiters: (() => void)[] = [];
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }
}

export interface ClientOptions {
  apiKey: string;
  baseUrl: string;
  rpm?: number;
  concurrency?: number;
  maxAttempts?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  timeoutMs?: number;
  /** Maximum HTTP requests this client may send (retries included). */
  maxCalls?: number;
  recorder?: CallRecorder;
  fetch?: typeof fetch;
  sleep?: Sleep;
  now?: () => number;
}

export interface Request {
  task: string;
  /** Path template with {placeholders}, recorded as the endpoint. */
  endpoint: string;
  params?: Record<string, string>;
  query?: Record<string, string | number | undefined | null>;
}

export interface Response<T> {
  status: number;
  ok: boolean;
  data: T | null;
  /** Error message from the body, for non-2xx responses. */
  errorText: string | null;
  path: string;
  endpoint: string;
  fetchedAt: Date;
}

const RETRYABLE = (s: number) => s === 0 || s === 408 || s === 429 || s >= 500;

export function buildPath(req: Request): string {
  const path = req.endpoint.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = req.params?.[k];
    if (v === undefined) throw new Error(`missing path param ${k} for ${req.endpoint}`);
    return encodeURIComponent(v);
  });
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query ?? {})) {
    if (v !== undefined && v !== null) qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

export class CoinGeckoClient {
  private readonly o: Required<Omit<ClientOptions, "recorder" | "maxCalls">> & {
    recorder?: CallRecorder;
    maxCalls: number;
  };
  private readonly limiter: RateLimiter;
  private readonly sem: Semaphore;
  private sent = 0;

  constructor(opts: ClientOptions) {
    if (!opts.apiKey) throw new Error("CoinGecko API key missing");
    this.o = {
      rpm: 400,
      concurrency: 8,
      maxAttempts: 5,
      baseBackoffMs: 1000,
      maxBackoffMs: 30_000,
      timeoutMs: 30_000,
      maxCalls: Number.POSITIVE_INFINITY,
      fetch: globalThis.fetch,
      sleep: realSleep,
      now: Date.now,
      ...opts,
    };
    this.limiter = new RateLimiter(this.o.rpm, this.o.now, this.o.sleep);
    this.sem = new Semaphore(this.o.concurrency);
  }

  /** HTTP requests sent by this client, retries included. */
  get callsSent(): number {
    return this.sent;
  }

  private scrub(text: string): string {
    return text.split(this.o.apiKey).join("[redacted]");
  }

  private backoff(attempt: number, retryAfter: string | null): number {
    const ra = retryAfter ? Number(retryAfter) : Number.NaN;
    if (Number.isFinite(ra) && ra >= 0) return Math.min(ra * 1000, this.o.maxBackoffMs);
    const exp = this.o.baseBackoffMs * 2 ** (attempt - 1);
    return Math.min(exp + Math.floor(Math.random() * this.o.baseBackoffMs), this.o.maxBackoffMs);
  }

  /**
   * Sends one logical request, retrying 429/5xx/network errors. Returns non-retryable responses
   * (2xx and 4xx) as they are; throws CoinGeckoError when retries run out and
   * BudgetExceededError when the call budget would be exceeded.
   */
  async request<T>(req: Request): Promise<Response<T>> {
    const path = buildPath(req);
    const url = this.o.baseUrl.replace(/\/$/, "") + path;
    let lastStatus = 0;
    let lastError = "";
    for (let attempt = 1; attempt <= this.o.maxAttempts; attempt++) {
      const res = await this.sem.run(async () => {
        if (this.sent >= this.o.maxCalls) throw new BudgetExceededError(this.o.maxCalls);
        await this.limiter.acquire();
        this.sent++;
        const started = this.o.now();
        let status = 0;
        let body: unknown = null;
        let errorText: string | null = null;
        let retryAfter: string | null = null;
        try {
          const r = await this.o.fetch(url, {
            headers: { accept: "application/json", "x-cg-pro-api-key": this.o.apiKey },
            signal: AbortSignal.timeout(this.o.timeoutMs),
          });
          status = r.status;
          retryAfter = r.headers.get("retry-after");
          const text = await r.text();
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
            if (!r.ok) errorText = this.scrub(text.slice(0, 300));
          }
          if (!r.ok && errorText === null) errorText = this.scrub(extractError(body));
        } catch (e) {
          status = 0;
          errorText = this.scrub(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
        }
        const ms = Math.round(this.o.now() - started);
        const ok = status >= 200 && status < 300;
        await this.o.recorder?.({
          task: req.task,
          endpoint: req.endpoint,
          path,
          status,
          ms,
          credits: ok ? 1 : 0,
          attempt,
          error: errorText,
        });
        return { status, ok, body, errorText, retryAfter };
      });
      if (!RETRYABLE(res.status)) {
        return {
          status: res.status,
          ok: res.ok,
          data: res.ok ? (res.body as T) : null,
          errorText: res.errorText,
          path,
          endpoint: req.endpoint,
          fetchedAt: new Date(this.o.now()),
        };
      }
      lastStatus = res.status;
      lastError = res.errorText ?? "";
      if (attempt < this.o.maxAttempts) await this.o.sleep(this.backoff(attempt, res.retryAfter));
    }
    throw new CoinGeckoError(lastStatus, path, `retries exhausted (${lastError})`);
  }

  /** Like request(), but throws CoinGeckoError on any non-2xx status. */
  async get<T>(req: Request): Promise<Response<T> & { data: T }> {
    const r = await this.request<T>(req);
    if (!r.ok || r.data === null) throw new CoinGeckoError(r.status, r.path, r.errorText ?? "");
    return r as Response<T> & { data: T };
  }
}

function extractError(body: unknown): string {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    const st = b.status as Record<string, unknown> | undefined;
    if (st && typeof st.error_message === "string") return st.error_message;
    if (typeof b.error === "string") return b.error;
    const errs = b.errors as { title?: string }[] | undefined;
    if (Array.isArray(errs) && errs[0]?.title) return String(errs[0].title);
  }
  return "";
}

// ---- default client for the API server (lazy, so importing this file does not require env).
let defaultClient: CoinGeckoClient | null = null;
let callsThisProcess = 0;
export const coingeckoCallCount = () => callsThisProcess;

export async function cg<T>(
  path: string,
  params: Record<string, string | number> = {},
): Promise<T> {
  if (!defaultClient) {
    const { env } = await import("../env.ts");
    defaultClient = new CoinGeckoClient({
      apiKey: env.COINGECKO_API_KEY,
      baseUrl: env.COINGECKO_BASE_URL,
      rpm: env.COINGECKO_RPM,
    });
  }
  callsThisProcess++;
  const r = await defaultClient.get<T>({ task: "server", endpoint: path, query: params });
  return r.data;
}
