// Daily Challenge as a Solana Action / Blink (issue #19). Self-contained Hono app, mounted at the
// server root with `app.route("/", actionsApp(...))`.
//
//   GET  /actions.json                          rules mapping /daily to the Action API
//   GET  /api/actions/daily                     today's card: metadata + RUG / RUN buttons
//   POST /api/actions/daily?side=rug|run&day=   devnet Memo tx recording the pick (fee: relayer if set)
//   POST /api/actions/daily/open?day=           external link to the app
//   GET  /api/actions/daily/reveal?day=         a closed day: answer, identity, Merkle proof
//   POST /api/actions/daily/reveal/link?day=&to= external link to GeckoTerminal / CoinGecko / app
//   GET  /api/actions/daily/image.png|.svg      card image (?day=&layout=square|wide&reveal=1)
//
// Rule 4: nothing before the reveal reads `DailySource.reveal`. The reveal routes refuse any day
// that has not closed (00:00 UTC the next day).
import {
  ATTRIBUTION,
  addressBytes,
  cardMetaHash,
  type DisguisedCard,
  leafHash,
  rootFromProof,
} from "@beagly/shared";
import { type Address, isAddress, type KeyPairSigner } from "@solana/kit";
import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { assertNoLeak } from "../data/features.ts";
import { clientIp } from "../relay/index.ts";
import { createLimiter } from "../relay/limiter.ts";
import { cardFacts, ruleText, venueName } from "./card-text.ts";
import { cardSvg, escapeXml, type Layout, svgToPng } from "./image.ts";
import type { BlockhashSource } from "./onchain.ts";
import {
  addDays,
  challengeEnd,
  challengeStart,
  DAY_MS,
  type DailyPick,
  type DailySource,
  dailyPick,
  dayOf,
  dayStart,
  disguise,
  type OnchainReader,
  type OnchainSet,
  type PracticeSet,
  type RevealedCard,
  type SafeCard,
} from "./source.ts";
import {
  ACTION_HEADERS,
  type Action,
  type ActionsJson,
  type ExternalLinkResponse,
  type TransactionResponse,
} from "./spec.ts";
import { buildPickTransaction, pickMemo, type Side } from "./tx.ts";

export interface ActionsDeps {
  source: DailySource;
  /** Devnet `CardSet` reader. Without it the set is used unchecked (tests and local dev). */
  onchain?: OnchainReader;
  blockhash: BlockhashSource;
  /** Public absolute base URL of this API (icons must be absolute). Defaults to the request origin. */
  publicUrl?: string;
  /** The game (frontend/app). Daily page: `${appUrl}/daily?day=YYYY-MM-DD`. */
  appUrl: string;
  now?: () => number;
  /** Uncached PNG renders allowed per minute (each blocks the event loop ~0.2 s). Default 30. */
  rendersPerMinute?: number;
  /** The relayer pays the pick's fee, so a player with 0 SOL can pick. Without it the player pays. */
  sponsor?: SponsorConfig;
}

export interface SponsorConfig {
  signer: KeyPairSigner;
  /** Sponsored pick txs built per UTC day, all wallets. Default 1000. */
  maxPerDay?: number;
  /** Per wallet per UTC day, so a rejected wallet prompt can be retried. Default 3. */
  perWalletPerDay?: number;
  /** Per client IP per minute. Default 10. */
  perIpPerMinute?: number;
  /** TRUSTED_PROXY_HOPS, for the client IP. Default 1. */
  proxyHops?: number;
}

const ATTRIBUTION_LINE = `${ATTRIBUTION.onchain.text}. ${ATTRIBUTION.api.text}.`;
const EXPLORER = "https://explorer.solana.com";
/** Action POST bodies are `{ "account": "<base58>" }`; anything larger is refused unread. */
const MAX_BODY_BYTES = 4096;
/**
 * Picks close this long before the reveal. A pick tx carries a blockhash valid for about 60-90 s
 * (and up to 10 s old from the shared cache): built at 23:59:30, it could be signed after 00:00
 * with the answer in hand and its memo would still name day D.
 */
export const PICK_CUTOFF_MS = 2 * 60_000;

/** The app page the Blink links to; frontend/app (Izhar) owns it. */
export const appDailyUrl = (appUrl: string, day: string) =>
  `${appUrl.replace(/\/$/, "")}/daily?day=${day}`;

class ActionFail extends Error {
  readonly status: 400 | 403 | 404 | 409 | 413 | 429 | 500 | 503;
  constructor(status: ActionFail["status"], message: string) {
    super(message);
    this.status = status;
  }
}

interface Ready {
  set: PracticeSet;
  onchain: OnchainSet | null;
}

export function actionsApp(deps: ActionsDeps): Hono {
  const now = deps.now ?? Date.now;
  const app = new Hono();

  // Spec "OPTIONS response": every Action route and actions.json answers CORS preflight and
  // carries the Action headers. `*` origin only on these paths.
  for (const path of ["/actions.json", "/api/actions/*"]) {
    app.use(path, async (c, next) => {
      if (c.req.method === "OPTIONS") return c.body(null, 204, ACTION_HEADERS);
      await next();
      for (const [k, v] of Object.entries(ACTION_HEADERS)) c.res.headers.set(k, v);
    });
  }

  // Before any handler reads the body (after the CORS middleware, so a 413 keeps its headers).
  app.post(
    "/api/actions/*",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => fail(c, 413, "Request body is too large."),
    }),
  );

  app.onError((err, c) => {
    if (err instanceof ActionFail) return fail(c, err.status, err.message);
    console.error("actions:", err instanceof Error ? err.message : err);
    return fail(c, 500, "Something went wrong on our side. Try again in a minute.");
  });

  const base = (c: Context) => (deps.publicUrl ?? new URL(c.req.url).origin).replace(/\/$/, "");
  /**
   * Cache-Control for a response whose links come from `base(c)`. Without PUBLIC_API_URL the base
   * is the request's Host header, so a shared cache must not keep it: a request with
   * `Host: evil.example` would otherwise poison the icon and links for everyone.
   */
  const linkCache = (c: Context, seconds: number) =>
    c.header(
      "Cache-Control",
      deps.publicUrl ? `public, max-age=${seconds}` : `private, max-age=${seconds}`,
    );
  const today = () => dayOf(now());
  const closed = (day: string) => (dayStart(day) as number) + DAY_MS <= now();
  const picksClosed = (day: string) => (dayStart(day) as number) + DAY_MS - PICK_CUTOFF_MS <= now();

  // Fixed-window limit on uncached PNG renders, shared by every request.
  const rendersPerMinute = deps.rendersPerMinute ?? 30;
  let renderWindow = { start: 0, used: 0 };
  const canRender = () => {
    const t = now();
    if (t - renderWindow.start >= 60_000) renderWindow = { start: t, used: 0 };
    if (renderWindow.used >= rendersPerMinute) return false;
    renderWindow.used++;
    return true;
  };

  // Sponsored picks: in-memory counters (one process; a restart resets them).
  const sponsor = deps.sponsor;
  const ipLimiter = createLimiter({
    max: sponsor?.perIpPerMinute ?? 10,
    windowMs: 60_000,
    now,
  });
  let sponsored = { day: "", total: 0, perWallet: new Map<string, number>() };
  /** Counts one sponsored build, or throws 429. Never falls back to player-pays. */
  function takeSponsored(c: Context, s: SponsorConfig, day: string, account: string) {
    if (!ipLimiter.take(clientIp(c, s.proxyHops ?? 1)))
      throw new ActionFail(429, "Too many picks from this network. Try again in a minute.");
    if (sponsored.day !== day) sponsored = { day, total: 0, perWallet: new Map() };
    const mine = sponsored.perWallet.get(account) ?? 0;
    if (mine >= (s.perWalletPerDay ?? 3))
      throw new ActionFail(
        429,
        "This wallet has used its free pick transactions for today. Try again tomorrow.",
      );
    if (sponsored.total >= (s.maxPerDay ?? 1000))
      throw new ActionFail(429, "Free picks are used up for today. Try again after 00:00 UTC.");
    sponsored.perWallet.set(account, mine + 1);
    sponsored.total++;
  }

  /** The published set, checked against devnet when a reader is configured. */
  async function ready(): Promise<Ready | null> {
    const set = await deps.source.set();
    if (!set) return null;
    if (!deps.onchain) return { set, onchain: null };
    const oc = await deps.onchain.cardSet(set.setId);
    if (!oc) return null; // not published on Solana: not playable
    if (oc.kind !== "Practice" || oc.root !== set.root || oc.leafCount !== set.leafCount)
      throw new ActionFail(503, "The Daily Challenge set does not match Solana. Try again later.");
    return { set: { ...set, publishedAt: oc.publishedAt }, onchain: oc };
  }

  function parseDay(raw: string | undefined, fallback: string): string {
    const day = raw ?? fallback;
    if (dayStart(day) === null) throw new ActionFail(400, "day must be a date like 2026-12-12.");
    return day;
  }

  async function safeCard(r: Ready, pick: DailyPick): Promise<SafeCard> {
    const card = await deps.source.card(r.set.setId, pick.leafIndex);
    if (!card) throw new ActionFail(503, "Today's card is not available yet.");
    // Defence in depth: the card must pass the same leak guard as the dataset build.
    try {
      assertNoLeak(card.features, { strings: [], numbers: [] });
    } catch {
      throw new ActionFail(500, "Today's card failed the leak check and is withheld.");
    }
    return card;
  }

  const imageUrl = (c: Context, day: string, o: { reveal?: boolean; layout?: Layout } = {}) =>
    `${base(c)}/api/actions/daily/image.png?day=${day}${o.layout === "wide" ? "&layout=wide" : ""}${o.reveal ? "&reveal=1" : ""}`;

  // ---- actions.json (spec "actions.json"): website path /daily maps to the Action API.
  app.get("/actions.json", (c) =>
    c.json({
      rules: [
        { pathPattern: "/daily", apiPath: "/api/actions/daily" },
        { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
      ],
    } satisfies ActionsJson),
  );

  // ---- GET: today's card.
  app.get("/api/actions/daily", async (c) => {
    const day = today();
    const r = await ready();
    const pick = r && dailyPick(r.set, day);
    if (!r || !pick || picksClosed(day)) {
      linkCache(c, 60);
      const message = !r
        ? "No Daily Challenge is published yet."
        : pick
          ? `Picks for today closed at 23:58 UTC. The answer opens at 00:00 UTC.`
          : day < challengeStart(r.set)
            ? `The first Daily Challenge opens ${challengeStart(r.set)} 00:00 UTC.`
            : `Every card in this set has been played; the last Daily Challenge was ${challengeEnd(r.set)}.`;
      return c.json({
        type: "action",
        icon: imageUrl(c, day),
        title: "Beagly Daily Challenge",
        description:
          "No Daily Challenge is open right now. Beagly is a free RUG/RUN prediction game on real Solana tokens.",
        label: "No challenge today",
        disabled: true,
        error: { message },
      } satisfies Action);
    }
    const card = await safeCard(r, pick);
    const f = card.features;
    const facts = cardFacts(f)
      .map((x) => `${x.label}: ${x.value}`)
      .join(" · ");
    const href = (side: Side) => `/api/actions/daily?side=${side}&day=${day}`;
    linkCache(c, 60);
    return c.json({
      type: "action",
      icon: imageUrl(c, day),
      title: `Beagly Daily Challenge #${pick.number}: RUG or RUN?`,
      description:
        `Token #${disguise(r.set, day)} on ${venueName(f.venue)}, as it looked 24 hours after its pool opened. ` +
        `${facts}. Will it still be trading after 7 days (RUN), or is it a RUG? ` +
        `Free practice: no stake, your pick is recorded in a Solana devnet memo. ` +
        `The answer opens at 00:00 UTC. ${ATTRIBUTION_LINE}`,
      label: "Pick RUG or RUN",
      links: {
        actions: [
          { type: "transaction", href: href("rug"), label: "RUG" },
          { type: "transaction", href: href("run"), label: "RUN" },
        ],
      },
      // Extra field (the spec allows them): the same card shape the app gets from the deal route,
      // so it can draw the Daily card like a Practice or Quick card. T0+24h values only.
      card: {
        setId: r.set.setId,
        leafIndex: pick.leafIndex,
        alias: `Token #${disguise(r.set, day)}`,
        features: f as unknown as DisguisedCard["features"],
        sources: card.sources ?? [],
      } satisfies DisguisedCard,
    } satisfies Action & { card: DisguisedCard });
  });

  async function readAccount(c: Context): Promise<string | undefined> {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return undefined;
    }
    const account = (body as { account?: unknown } | null)?.account;
    return typeof account === "string" ? account : undefined;
  }

  // ---- POST: the pick transaction.
  app.post("/api/actions/daily", async (c) => {
    const side = c.req.query("side");
    if (side !== "rug" && side !== "run") throw new ActionFail(400, "side must be rug or run.");
    const account = await readAccount(c);
    if (!account || !isAddress(account))
      throw new ActionFail(400, "account must be a base58 Solana address.");
    const day = parseDay(c.req.query("day"), today());
    if (day > today())
      throw new ActionFail(
        409,
        `The Daily Challenge for ${day} has not opened yet. It opens at 00:00 UTC on ${day}.`,
      );
    if (day !== today())
      throw new ActionFail(
        409,
        "This Daily Challenge has closed. Open the Blink again for today's card.",
      );
    if (picksClosed(day))
      throw new ActionFail(
        409,
        `Picks for ${day} closed at 23:58 UTC. The answer opens at 00:00 UTC on ${addDays(day, 1)}.`,
      );
    const r = await ready();
    const pick = r && dailyPick(r.set, day);
    if (!r || !pick) throw new ActionFail(404, "No Daily Challenge is open right now.");
    const input = {
      account,
      day,
      setId: r.set.setId,
      leafIndex: pick.leafIndex,
      root: r.set.root,
      side: side as Side,
    };
    let lifetime: Awaited<ReturnType<BlockhashSource>>;
    try {
      lifetime = await deps.blockhash();
    } catch {
      throw new ActionFail(503, "Solana devnet did not answer. Try again in a minute.");
    }
    const revealAt = new Date((dayStart(day) as number) + DAY_MS);
    const hours = Math.max(1, Math.ceil((revealAt.getTime() - now()) / 3_600_000));
    const label = side.toUpperCase();
    if (sponsor) takeSponsored(c, sponsor, day, account);
    const transaction = await buildPickTransaction(input, lifetime, sponsor?.signer);
    c.header("Cache-Control", "no-store");
    return c.json({
      type: "transaction",
      transaction,
      message: `Records your ${label} pick for Daily Challenge #${pick.number} in a devnet memo (${pickMemo(input).length} bytes). ${sponsor ? "No tokens move and no SOL needed: Beagly pays the devnet fee." : "No tokens move; only the devnet network fee."}`,
      links: {
        next: {
          type: "inline",
          action: {
            type: "action",
            icon: imageUrl(c, day),
            title: `Pick recorded: ${label}`,
            description:
              `Your ${label} pick for Daily Challenge #${pick.number} is on Solana devnet. ` +
              `Come back after the reveal at 00:00 UTC (in about ${hours} h) to see what happened ` +
              `and check the answer against the set's root on Solana. ${ATTRIBUTION_LINE}`,
            label: "Pick recorded",
            links: {
              actions: [
                {
                  type: "external-link",
                  href: `/api/actions/daily/open?day=${day}`,
                  label: "Open Beagly",
                },
              ],
            },
          },
        },
      },
    } satisfies TransactionResponse);
  });

  // ---- external link to the app (spec v2.3 `external-link`).
  app.post("/api/actions/daily/open", (c) => {
    const day = parseDay(c.req.query("day"), today());
    return c.json({
      type: "external-link",
      externalLink: appDailyUrl(deps.appUrl, day),
    } satisfies ExternalLinkResponse);
  });

  /** A closed day's reveal with every hash recomputed. */
  async function loadReveal(r: Ready, day: string) {
    const pick = dailyPick(r.set, day);
    if (!pick) throw new ActionFail(404, `There was no Daily Challenge on ${day}.`);
    const card = await deps.source.reveal(r.set.setId, pick.leafIndex);
    if (!card) throw new ActionFail(503, "The reveal for this day is not available yet.");
    return { pick, card, verification: verify(r, pick, card) };
  }

  function requireClosed(day: string) {
    if (!closed(day))
      throw new ActionFail(
        403,
        `The answer for ${day} opens at 00:00 UTC on ${addDays(day, 1)}. Make your pick first.`,
      );
  }

  // ---- GET: yesterday's (or any closed day's) answer, identity and proof.
  app.get("/api/actions/daily/reveal", async (c) => {
    const day = parseDay(c.req.query("day"), addDays(today(), -1));
    requireClosed(day);
    const r = await ready();
    if (!r) throw new ActionFail(404, "No Daily Challenge set is published.");
    const { pick, card, verification } = await loadReveal(r, day);
    const label = card.outcome === 1 ? "RUG" : "RUN";
    const links = identityLinks(card);
    const link = (to: string, text: string) => ({
      type: "external-link" as const,
      href: `/api/actions/daily/reveal/link?day=${day}&to=${to}`,
      label: text,
    });
    const v = verification;
    linkCache(c, 300);
    return c.json({
      type: "action",
      icon: imageUrl(c, day, { reveal: true }),
      title: `Daily Challenge #${pick.number}: ${card.name} ($${card.symbol}) was a ${label}`,
      description:
        `Token #${disguise(r.set, day)} was ${card.name} ($${card.symbol}). CA ${card.mint}, pool ${card.pool}, ` +
        `launched ${new Date(card.launchedAt * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC. ` +
        `${ruleText(r.set.ruleVersion)} ` +
        `Proof: leaf ${pick.leafIndex} of set ${r.set.setId} hashes to root ${v.recomputedRoot.slice(0, 12)}…, ` +
        `${v.rootMatches ? "which matches the published root" : "which does NOT match the published root"}` +
        `${v.onchain ? (v.onchain.matches ? " on Solana devnet." : " but NOT the root on Solana devnet.") : " (Solana check not configured)."} ` +
        `${ATTRIBUTION_LINE}`,
      label: "Revealed",
      links: {
        actions: [
          link("token", "Token on GeckoTerminal"),
          link("pool", "Pool on GeckoTerminal"),
          ...(links.coingecko ? [link("coingecko", "Coin on CoinGecko")] : []),
          link("app", "Open Beagly"),
        ],
      },
      // Extra fields are allowed by the spec ("allow additional fields"); the app reads these.
      reveal: {
        day,
        number: pick.number,
        outcome: label,
        ruleVersion: r.set.ruleVersion,
        rule: ruleText(r.set.ruleVersion),
        token: {
          name: card.name,
          symbol: card.symbol,
          mint: card.mint,
          pool: card.pool,
          launchedAt: new Date(card.launchedAt * 1000).toISOString(),
          coingeckoCoinId: card.coingeckoCoinId,
        },
        links,
        proof: {
          setId: r.set.setId,
          leafIndex: pick.leafIndex,
          snapshotSha256: card.snapshotSha256,
          metaHash: card.metaHash,
          salt: card.salt,
          leafHash: card.leafHash,
          siblings: card.proof,
        },
        verification,
        attribution: ATTRIBUTION,
      },
    });
  });

  app.post("/api/actions/daily/reveal/link", async (c) => {
    const day = parseDay(c.req.query("day"), addDays(today(), -1));
    const to = c.req.query("to");
    if (to === "app")
      return c.json({
        type: "external-link",
        externalLink: appDailyUrl(deps.appUrl, day),
      } satisfies ExternalLinkResponse);
    requireClosed(day);
    const r = await ready();
    if (!r) throw new ActionFail(404, "No Daily Challenge set is published.");
    const { card } = await loadReveal(r, day);
    const links = identityLinks(card);
    const url =
      to === "token"
        ? links.geckoterminalToken
        : to === "pool"
          ? links.geckoterminalPool
          : to === "coingecko"
            ? links.coingecko
            : null;
    if (!url) throw new ActionFail(400, "to must be token, pool, coingecko or app.");
    return c.json({ type: "external-link", externalLink: url } satisfies ExternalLinkResponse);
  });

  // ---- card image.
  async function image(c: Context, format: "png" | "svg") {
    const day = parseDay(c.req.query("day"), today());
    const layout: Layout = c.req.query("layout") === "wide" ? "wide" : "square";
    const wantReveal = c.req.query("reveal") === "1";
    if ((dayStart(day) as number) > now()) throw new ActionFail(404, "That day has not started.");
    if (wantReveal) requireClosed(day);
    const r = await ready();
    const pick = r && dailyPick(r.set, day);
    let svg: string;
    if (!r || !pick) {
      svg = placeholderSvg(layout);
    } else {
      const card = await safeCard(r, pick);
      let reveal: { label: "RUG" | "RUN"; name: string; symbol: string } | undefined;
      if (wantReveal) {
        const rv = await loadReveal(r, day);
        reveal = {
          label: rv.card.outcome === 1 ? "RUG" : "RUN",
          name: rv.card.name,
          symbol: rv.card.symbol,
        };
      }
      svg = cardSvg({
        layout,
        number: pick.number,
        disguise: disguise(r.set, day),
        venue: venueName(card.features.venue),
        facts: cardFacts(card.features),
        chart: card.features.chart,
        reveal,
      });
    }
    c.header("Cache-Control", closed(day) || !pick ? "public, max-age=300" : "public, max-age=120");
    if (format === "svg")
      return c.body(svg, 200, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        // Served with CORS *: if the SVG is ever opened as a document, nothing in it may run.
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff",
      });
    const pending = svgToPng(svg, canRender);
    if (!pending) {
      c.header("Retry-After", "60");
      throw new ActionFail(503, "Too many new images right now. Try again in a minute.");
    }
    const png = await pending;
    return c.body(png as Uint8Array<ArrayBuffer>, 200, {
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
    });
  }
  app.get("/api/actions/daily/image.png", (c) => image(c, "png"));
  app.get("/api/actions/daily/image.svg", (c) => image(c, "svg"));

  return app;
}

function fail(c: Context, status: number, message: string) {
  c.header("Cache-Control", "no-store");
  return c.json({ message }, status as 400);
}

export function identityLinks(card: RevealedCard) {
  return {
    geckoterminalToken: `https://www.geckoterminal.com/solana/tokens/${card.mint}`,
    geckoterminalPool: `https://www.geckoterminal.com/solana/pools/${card.pool}`,
    coingecko: card.coingeckoCoinId
      ? `https://www.coingecko.com/en/coins/${encodeURIComponent(card.coingeckoCoinId)}`
      : null,
  };
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

/** Recomputes meta hash, leaf hash and root from the revealed data (hash scheme v1). */
export function verify(r: Ready, pick: DailyPick, card: RevealedCard) {
  const meta = cardMetaHash(
    addressBytes(card.mint as Address),
    addressBytes(card.pool as Address),
    Buffer.from(card.snapshotSha256, "hex"),
    r.set.ruleCode,
  );
  const leaf = leafHash(
    r.set.setId,
    pick.leafIndex,
    card.outcome,
    meta,
    Buffer.from(card.salt, "hex"),
  );
  const root = hex(
    rootFromProof(
      leaf,
      pick.leafIndex,
      card.proof.map((p) => Buffer.from(p, "hex")),
    ),
  );
  return {
    metaMatches: hex(meta) === card.metaHash,
    leafMatches: hex(leaf) === card.leafHash,
    recomputedRoot: root,
    publishedRoot: r.set.root,
    rootMatches: root === r.set.root,
    challengeStart: challengeStart(r.set),
    onchain: r.onchain
      ? {
          address: r.onchain.address,
          root: r.onchain.root,
          matches: r.onchain.root === root,
          explorer: `${EXPLORER}/address/${r.onchain.address}?cluster=devnet`,
        }
      : null,
  };
}

function placeholderSvg(layout: Layout): string {
  const [W, H] = layout === "wide" ? [1200, 630] : [1080, 1080];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="#0f1115"/>` +
    `<text x="${W / 2}" y="${H / 2 - 20}" font-family="Geist" font-size="64" font-weight="700" fill="#f5b942" text-anchor="middle">BEAGLY</text>` +
    `<text x="${W / 2}" y="${H / 2 + 50}" font-family="Geist" font-size="32" fill="#9aa3b2" text-anchor="middle">${escapeXml("RUG or RUN? A new Daily Challenge is coming.")}</text>` +
    `</svg>`
  );
}
