// Daily Challenge Blink: spec shape, headers, the pick transaction, no answer leaks, the reveal,
// deterministic card choice and the card image. Fixtures only: no network, no key, no devnet.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ATTRIBUTION, type DisguisedCard } from "@beagly/shared";
import {
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from "@solana/kit";
import { Hono } from "hono";
import { activeHoursText, cardFacts, usd } from "./card-text.ts";
import { makeFixture } from "./fixture.ts";
import { cachedCardSetReader } from "./onchain.ts";
import { actionsApp } from "./routes.ts";
import {
  challengeStart,
  DAY_MS,
  dailyOrder,
  dailyPick,
  dayOf,
  disguise,
  noDailySource,
  type OnchainReader,
} from "./source.ts";
import { ACTION_VERSION, DEVNET_BLOCKCHAIN_ID, MEMO_PROGRAM_ID } from "./spec.ts";
import { pickCommitment } from "./tx.ts";

const NOW = Date.parse("2026-12-20T15:00:00Z");
const TODAY = "2026-12-20";
const YESTERDAY = "2026-12-19";
const PUBLISHED = Date.parse("2026-12-10T08:00:00Z") / 1000; // challenge starts 2026-12-11
const PLAYER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const BLOCKHASH = {
  blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k",
  lastValidBlockHeight: 1000n,
};
const API = "https://api.beagly.test";
const APP = "https://app.beagly.test";

function setup(
  o: {
    onchain?: OnchainReader;
    blockhashFails?: boolean;
    now?: number;
    /** Leaves in the fixture set. */
    n?: number;
    /** null: no PUBLIC_API_URL, links use the request origin. */
    publicUrl?: string | null;
    rendersPerMinute?: number;
  } = {},
) {
  const fx = makeFixture(PUBLISHED, o.n);
  const app = actionsApp({
    source: fx.source,
    onchain: o.onchain,
    blockhash: async () => {
      if (o.blockhashFails) throw new Error("rpc down");
      return BLOCKHASH;
    },
    ...(o.publicUrl === null ? {} : { publicUrl: o.publicUrl ?? API }),
    appUrl: APP,
    now: () => o.now ?? NOW,
    ...(o.rendersPerMinute === undefined ? {} : { rendersPerMinute: o.rendersPerMinute }),
  });
  const req = (path: string, init?: RequestInit) => app.request(`http://localhost${path}`, init);
  const post = (path: string, body: unknown) =>
    req(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { fx, app, req, post };
}

function assertActionHeaders(res: Response) {
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.equal(res.headers.get("access-control-allow-methods"), "GET,POST,PUT,OPTIONS");
  const allow = res.headers.get("access-control-allow-headers") ?? "";
  for (const h of ["Content-Type", "Authorization", "Content-Encoding", "Accept-Encoding"])
    assert.ok(allow.includes(h), `Access-Control-Allow-Headers has ${h}`);
  assert.equal(res.headers.get("x-action-version"), ACTION_VERSION);
  assert.equal(res.headers.get("x-blockchain-ids"), DEVNET_BLOCKCHAIN_ID);
  assert.match(res.headers.get("access-control-expose-headers") ?? "", /X-Action-Version/);
}

function decodeTx(b64: string) {
  const bytes = getBase64Encoder().encode(b64);
  const tx = getTransactionDecoder().decode(bytes);
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  return { tx, msg, bytes };
}

describe("actions.json and headers", () => {
  test("actions.json maps /daily to the Action API, with CORS", async () => {
    const { req } = setup();
    const res = await req("/actions.json");
    assert.equal(res.status, 200);
    assertActionHeaders(res);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    const body = (await res.json()) as { rules: { pathPattern: string; apiPath: string }[] };
    assert.deepEqual(body.rules[0], { pathPattern: "/daily", apiPath: "/api/actions/daily" });
    assert.ok(
      body.rules.every((r) => typeof r.pathPattern === "string" && r.apiPath.startsWith("/")),
    );
  });

  test("OPTIONS preflight answers 204 with the Action headers on every route", async () => {
    const { req } = setup();
    for (const path of [
      "/actions.json",
      "/api/actions/daily",
      "/api/actions/daily/reveal",
      "/api/actions/daily/image.png",
    ]) {
      const res = await req(path, {
        method: "OPTIONS",
        headers: { Origin: "https://dial.to", "Access-Control-Request-Method": "POST" },
      });
      assert.equal(res.status, 204, path);
      assertActionHeaders(res);
    }
  });

  test("errors also carry the Action headers and an ActionError body", async () => {
    const { post } = setup();
    const res = await post("/api/actions/daily?side=maybe", { account: PLAYER });
    assert.equal(res.status, 400);
    assertActionHeaders(res);
    const body = (await res.json()) as { message: string };
    assert.equal(typeof body.message, "string");
  });

  test("mounted like src/index.ts: errors, CORS and the rest of the server stay as they were", async () => {
    const fx = makeFixture(PUBLISHED);
    const server = new Hono();
    server.get("/health", (c) => c.json({ ok: true }));
    server.route(
      "/",
      actionsApp({
        source: fx.source,
        blockhash: async () => BLOCKHASH,
        appUrl: APP,
        now: () => NOW,
      }),
    );
    const health = await server.request("/health");
    assert.equal(health.status, 200);
    assert.equal(
      health.headers.get("access-control-allow-origin"),
      null,
      "not opened to any origin",
    );
    const bad = await server.request("/api/actions/daily?side=x", { method: "POST", body: "{}" });
    assert.equal(bad.status, 400);
    assertActionHeaders(bad);
    const ok = await server.request("/api/actions/daily");
    assert.equal(ok.status, 200);
    // Without PUBLIC_API_URL the icon uses the request origin.
    assert.match(
      ((await ok.json()) as { icon: string }).icon,
      /^http:\/\/localhost\/api\/actions\/daily\/image\.png/,
    );
  });
});

describe("GET /api/actions/daily", () => {
  test("metadata follows ActionGetResponse", async () => {
    const { req, fx } = setup();
    const res = await req("/api/actions/daily");
    assert.equal(res.status, 200);
    assertActionHeaders(res);
    const a = (await res.json()) as Record<string, unknown> & {
      links: { actions: { type: string; href: string; label: string }[] };
    };
    assert.equal(a.type, "action");
    for (const k of ["icon", "title", "description", "label"]) assert.equal(typeof a[k], "string");
    assert.ok((a.label as string).split(" ").length <= 5, "label is at most 5 words");
    const icon = new URL(a.icon as string);
    assert.equal(icon.origin, API);
    assert.match(icon.pathname, /\.png$/);
    assert.equal(a.disabled, undefined);
    assert.deepEqual(
      a.links.actions.map((l) => [l.type, l.label]),
      [
        ["transaction", "RUG"],
        ["transaction", "RUN"],
      ],
    );
    assert.equal(a.links.actions[0]?.href, `/api/actions/daily?side=rug&day=${TODAY}`);
    assert.equal(a.links.actions[1]?.href, `/api/actions/daily?side=run&day=${TODAY}`);
    const pick = dailyPick(fx.set, TODAY);
    assert.ok(pick);
    assert.match(a.title as string, new RegExp(`#${pick.number}`));
    const d = a.description as string;
    assert.ok(d.includes(ATTRIBUTION.onchain.text) && d.includes(ATTRIBUTION.api.text));
    assert.match(d, /24 hours after its pool opened/);
    assert.match(d, /Volume day 1: \$/);
    assert.doesNotMatch(d, /\b(bet|wager|gamble|gambling|casino|odds|safe)\b/i);
  });

  test("an unknown value reads 'unknown', never 0", async () => {
    const { fx, req } = setup();
    // Find a day that plays leaf 2 (price change unknown) and one that plays leaf 4 (no trades).
    const start = Date.parse(`${challengeStart(fx.set)}T12:00:00Z`);
    const dayFor = (leaf: number) => {
      for (let k = 0; k < fx.set.leafCount; k++) {
        const day = dayOf(start + k * DAY_MS);
        if (dailyPick(fx.set, day)?.leafIndex === leaf) return start + k * DAY_MS;
      }
      throw new Error("no day");
    };
    const now2 = dayFor(2);
    const r2 = await setup({ now: now2 }).req("/api/actions/daily");
    assert.match(
      ((await r2.json()) as { description: string }).description,
      /Price over day 1: unknown/,
    );
    const r4 = await setup({ now: dayFor(4) }).req("/api/actions/daily");
    const d4 = ((await r4.json()) as { description: string }).description;
    assert.match(d4, /Trades that sold: unknown/);
    assert.match(d4, /Wallets trading: unknown/);
    void req;
  });

  test("hours with trades count out of the card window (up to 25 candles), not 24", async () => {
    const { fx } = setup();
    const base = fx.cards[0]?.safe.features;
    assert.ok(base);
    const hours = (active: number | null) =>
      cardFacts({ ...base, volume: { ...base.volume, active_hours: active as number } }).find(
        (f) => f.label === "Hours with trades",
      )?.value;
    // A real card showed "25 of 24": T0 at 04:36 gives candles 04:00 … 04:00 next day.
    assert.equal(hours(25), "25 of 25");
    assert.equal(hours(21), "21 of 25");
    assert.equal(hours(null), "unknown");
    assert.equal(activeHoursText(undefined), "unknown");
    assert.equal(activeHoursText(Number.NaN), "unknown");
    for (let n = 0; n <= 25; n++) {
      const [a, b] = activeHoursText(n).split(" of ").map(Number);
      assert.ok(a !== undefined && b !== undefined && a <= b, `${n}: numerator ≤ denominator`);
    }
    // The served description says the same for every card of the set.
    for (const c of fx.cards) {
      const v = cardFacts(c.safe.features).find((f) => f.label === "Hours with trades")?.value;
      assert.equal(v, `${c.safe.features.volume.active_hours} of 25`);
    }
    const res = await setup().req("/api/actions/daily");
    const d = ((await res.json()) as { description: string }).description;
    assert.match(d, /Hours with trades: \d+ of 25/);
    assert.doesNotMatch(d, /of 24/);
  });

  test("carries today's card as a DisguisedCard with the Blink's alias", async () => {
    const { req, fx } = setup();
    const a = (await (await req("/api/actions/daily")).json()) as {
      description: string;
      card: DisguisedCard;
    };
    const pick = dailyPick(fx.set, TODAY);
    assert.ok(pick);
    const safe = fx.cards[pick.leafIndex]?.safe;
    assert.ok(safe);
    const alias = `Token #${disguise(fx.set, TODAY)}`;
    assert.deepEqual(a.card, {
      setId: fx.set.setId,
      leafIndex: pick.leafIndex,
      alias,
      features: safe.features,
      sources: safe.sources,
    });
    assert.ok(a.description.includes(alias));
    assert.deepEqual(Object.keys(a.card.sources[0] ?? {}).sort(), [
      "endpoint",
      "part",
      "provider",
      "window",
    ]);
  });

  test("no open challenge: no card field", async () => {
    for (const s of [
      setup({ now: Date.parse("2026-12-20T23:59:00Z") }),
      setup({ now: PUBLISHED * 1000 }),
    ]) {
      const a = (await (await s.req("/api/actions/daily")).json()) as Record<string, unknown>;
      assert.equal(a.disabled, true);
      assert.equal("card" in a, false);
    }
  });

  test("no published set: a disabled action with a non-fatal error", async () => {
    const app = actionsApp({
      source: noDailySource,
      blockhash: async () => BLOCKHASH,
      publicUrl: API,
      appUrl: APP,
      now: () => NOW,
    });
    const res = await app.request("http://localhost/api/actions/daily");
    assert.equal(res.status, 200);
    const a = (await res.json()) as {
      type: string;
      disabled: boolean;
      error: { message: string };
      icon: string;
    };
    assert.equal(a.type, "action");
    assert.equal(a.disabled, true);
    assert.equal("card" in a, false);
    assert.equal(typeof a.error.message, "string");
    const img = await app.request(new URL(a.icon).pathname + new URL(a.icon).search);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");
    const post = await app.request(`http://localhost/api/actions/daily?side=rug&day=${TODAY}`, {
      method: "POST",
      body: JSON.stringify({ account: PLAYER }),
    });
    assert.equal(post.status, 404);
  });
});

describe("POST /api/actions/daily", () => {
  test("builds an unsigned legacy Memo transaction with the player as fee payer", async () => {
    const { post, fx } = setup();
    for (const side of ["rug", "run"] as const) {
      const res = await post(`/api/actions/daily?side=${side}&day=${TODAY}`, { account: PLAYER });
      assert.equal(res.status, 200);
      assertActionHeaders(res);
      const body = (await res.json()) as {
        type: string;
        transaction: string;
        message: string;
        links: {
          next: {
            type: string;
            action: {
              type: string;
              title: string;
              description: string;
              links: { actions: { type: string; href: string }[] };
            };
          };
        };
      };
      assert.equal(body.type, "transaction");
      const { tx, msg } = decodeTx(body.transaction);
      // One required signature, the player's, still empty: the client signs.
      assert.deepEqual(Object.keys(tx.signatures), [PLAYER]);
      assert.equal(tx.signatures[PLAYER as keyof typeof tx.signatures], null);
      assert.equal(msg.version, "legacy");
      assert.equal(msg.header.numSignerAccounts, 1);
      assert.equal(msg.staticAccounts[0], PLAYER, "fee payer is the account from the request");
      assert.equal(msg.lifetimeToken, BLOCKHASH.blockhash);
      // Exactly one instruction, the Memo program; no System, Token or Beagly program: no transfer.
      assert.equal(msg.instructions.length, 1);
      assert.deepEqual([...msg.staticAccounts].sort(), [PLAYER, MEMO_PROGRAM_ID].sort());
      const ix = msg.instructions[0];
      assert.ok(ix);
      assert.equal(msg.staticAccounts[ix.programAddressIndex], MEMO_PROGRAM_ID);
      assert.deepEqual(
        (ix.accountIndices ?? []).map((i) => msg.staticAccounts[i]),
        [PLAYER],
      );
      const memo = new TextDecoder().decode(Uint8Array.from(ix.data ?? []));
      const pick = dailyPick(fx.set, TODAY);
      assert.ok(pick);
      const commit = pickCommitment({
        account: PLAYER,
        day: TODAY,
        setId: fx.set.setId,
        leafIndex: pick.leafIndex,
        root: fx.set.root,
        side,
      });
      assert.equal(
        memo,
        `beagly:daily:v1|${TODAY}|${fx.set.setId}|${pick.leafIndex}|${side.toUpperCase()}|${commit}`,
      );
      // Chaining: the inline next action says come back after the reveal and links to the app.
      assert.equal(body.links.next.type, "inline");
      assert.equal(body.links.next.action.type, "action");
      assert.match(body.links.next.action.description, /Come back after the reveal at 00:00 UTC/);
      assert.deepEqual(body.links.next.action.links.actions[0], {
        type: "external-link",
        href: `/api/actions/daily/open?day=${TODAY}`,
        label: "Open Beagly",
      });
    }
  });

  test("the commitment binds side, account and day", () => {
    const base = {
      account: PLAYER,
      day: TODAY,
      setId: 7,
      leafIndex: 3,
      root: "ab".repeat(32),
      side: "rug" as const,
    };
    const c = pickCommitment(base);
    assert.match(c, /^[0-9a-f]{64}$/);
    assert.notEqual(c, pickCommitment({ ...base, side: "run" }));
    assert.notEqual(c, pickCommitment({ ...base, day: YESTERDAY }));
    assert.notEqual(c, pickCommitment({ ...base, account: "11111111111111111111111111111111" }));
  });

  test("the open link points at the app's daily page", async () => {
    const { post } = setup();
    const res = await post(`/api/actions/daily/open?day=${TODAY}`, { account: PLAYER });
    assert.deepEqual(await res.json(), {
      type: "external-link",
      externalLink: `${APP}/daily?day=${TODAY}`,
    });
  });

  test("rejects a bad side, account, body or a closed day", async () => {
    const { post, req } = setup();
    const cases: [string, unknown, number][] = [
      [`/api/actions/daily?day=${TODAY}`, { account: PLAYER }, 400],
      [`/api/actions/daily?side=RUGX&day=${TODAY}`, { account: PLAYER }, 400],
      [`/api/actions/daily?side=rug&day=${TODAY}`, {}, 400],
      [`/api/actions/daily?side=rug&day=${TODAY}`, { account: "not-an-address" }, 400],
      [`/api/actions/daily?side=rug&day=${TODAY}`, { account: 42 }, 400],
      [`/api/actions/daily?side=rug&day=${TODAY}`, { account: `${PLAYER}0` }, 400],
      [`/api/actions/daily?side=rug&day=${TODAY}`, "{not json", 400],
      [`/api/actions/daily?side=rug&day=2026-13-01`, { account: PLAYER }, 400],
      [`/api/actions/daily?side=rug&day=${YESTERDAY}`, { account: PLAYER }, 409],
    ];
    for (const [path, body, status] of cases) {
      const res = await post(path, body);
      assert.equal(res.status, status, `${path} ${JSON.stringify(body)}`);
      const e = (await res.json()) as { message: string };
      assert.equal(typeof e.message, "string");
    }
    const get = await req(`/api/actions/daily?side=rug`, { method: "PUT" });
    assert.equal(get.status, 404);
  });

  test("devnet RPC down: 503 with a message, nothing built", async () => {
    const { post } = setup({ blockhashFails: true });
    const res = await post(`/api/actions/daily?side=rug&day=${TODAY}`, { account: PLAYER });
    assert.equal(res.status, 503);
    assert.match(((await res.json()) as { message: string }).message, /devnet/);
  });
});

describe("no answer leaks before the reveal", () => {
  /** Every pre-reveal response, as text (binary bodies as latin1, transactions decoded). */
  async function preRevealBodies(s: ReturnType<typeof setup>) {
    const out: string[] = [];
    const text = async (res: Response) => {
      const buf = Buffer.from(await res.arrayBuffer());
      const ct = res.headers.get("content-type") ?? "";
      let t = ct.includes("image/png") ? buf.toString("latin1") : buf.toString("utf8");
      t += JSON.stringify([...res.headers.entries()]);
      if (ct.includes("json")) {
        const j = JSON.parse(buf.toString("utf8")) as { transaction?: string };
        if (j.transaction) t += Buffer.from(decodeTx(j.transaction).bytes).toString("latin1");
      }
      out.push(t);
      return res.status;
    };
    await text(await s.req("/actions.json"));
    await text(await s.req("/api/actions/daily", { method: "OPTIONS" }));
    await text(await s.req("/api/actions/daily"));
    for (const side of ["rug", "run"])
      await text(await s.post(`/api/actions/daily?side=${side}&day=${TODAY}`, { account: PLAYER }));
    await text(await s.post(`/api/actions/daily/open?day=${TODAY}`, { account: PLAYER }));
    for (const q of ["", "&layout=wide"]) {
      await text(await s.req(`/api/actions/daily/image.svg?day=${TODAY}${q}`));
      await text(await s.req(`/api/actions/daily/image.png?day=${TODAY}${q}`));
    }
    // Asking for the answer early is refused, and the refusal holds nothing either.
    assert.equal(await text(await s.req(`/api/actions/daily/reveal?day=${TODAY}`)), 403);
    assert.equal(
      await text(await s.req(`/api/actions/daily/image.png?day=${TODAY}&reveal=1`)),
      403,
    );
    assert.equal(
      await text(await s.req(`/api/actions/daily/image.svg?day=${TODAY}&reveal=1`)),
      403,
    );
    assert.equal(
      await text(
        await s.post(`/api/actions/daily/reveal/link?day=${TODAY}&to=token`, { account: PLAYER }),
      ),
      403,
    );
    assert.equal(await text(await s.req(`/api/actions/daily/reveal?day=2026-12-21`)), 403);
    assert.equal(await text(await s.req(`/api/actions/daily/image.svg?day=2026-12-21`)), 404);
    return out;
  }

  test("the reveal data is never read before the day closes", async () => {
    const s = setup();
    await preRevealBodies(s);
    assert.equal(s.fx.source.revealCalls, 0);
  });

  test("no identity, outcome proof, launch date or today's value in any response", async () => {
    const s = setup();
    const bodies = await preRevealBodies(s);
    const pick = dailyPick(s.fx.set, TODAY);
    assert.ok(pick);
    const card = s.fx.cards[pick.leafIndex];
    assert.ok(card);
    const { secret, reveal } = card;
    const banned = [
      secret.name,
      secret.symbol,
      secret.mint,
      secret.pool,
      new Date(secret.launchedAt * 1000).toISOString().slice(0, 10),
      String(secret.launchedAt),
      reveal.salt,
      reveal.leafHash,
      reveal.metaHash,
      reveal.snapshotSha256,
      ...reveal.proof,
      "geckoterminal.com/solana",
      "coingecko.com/en/coins",
      "fixturedog",
      `was a ${secret.label}`,
      `outcome`,
      // Today's values, raw and as the card would format them.
      ...Object.values(secret.today).flatMap((v) => [String(v), usd(v)]),
    ];
    for (const body of bodies)
      for (const b of banned) {
        // PNG bytes are compressed: a short value such as "$0" shows up in them by chance (any
        // 2-byte string is about once per 64 KiB). The SVG of the same render is scanned in full.
        if (body.startsWith("\x89PNG") && b.length < 8) continue;
        assert.ok(
          !body.toLowerCase().includes(b.toLowerCase()),
          `pre-reveal response leaks "${b}"`,
        );
      }
  });

  test("pre-reveal responses are the same whatever the answer is", async () => {
    const a = setup();
    const b = setup();
    // Same set and card; only the hidden answer differs.
    b.fx.source.reveal = async (id, leaf) => {
      const r = b.fx.cards[leaf]?.reveal;
      return r && id === b.fx.set.setId ? { ...r, outcome: r.outcome === 1 ? 0 : 1 } : null;
    };
    assert.deepEqual(await preRevealBodies(a), await preRevealBodies(b));
  });
});

describe("GET /api/actions/daily/reveal", () => {
  test("yesterday: answer, identity, links and a proof that recomputes to the root", async () => {
    const { req, fx } = setup();
    const res = await req("/api/actions/daily/reveal");
    assert.equal(res.status, 200);
    assertActionHeaders(res);
    const a = (await res.json()) as {
      type: string;
      title: string;
      description: string;
      icon: string;
      links: { actions: { type: string; href: string; label: string }[] };
      reveal: {
        day: string;
        outcome: string;
        token: {
          name: string;
          symbol: string;
          mint: string;
          pool: string;
          launchedAt: string;
          coingeckoCoinId: string | null;
        };
        links: { geckoterminalToken: string; geckoterminalPool: string; coingecko: string | null };
        verification: {
          metaMatches: boolean;
          leafMatches: boolean;
          rootMatches: boolean;
          recomputedRoot: string;
          onchain: unknown;
        };
      };
    };
    const pick = dailyPick(fx.set, YESTERDAY);
    assert.ok(pick);
    const card = fx.cards[pick.leafIndex];
    assert.ok(card);
    assert.equal(a.type, "action");
    assert.equal(a.reveal.day, YESTERDAY);
    assert.equal(a.reveal.outcome, card.secret.label);
    assert.match(a.title, new RegExp(`was a ${card.secret.label}$`));
    assert.deepEqual(a.reveal.token, {
      name: card.secret.name,
      symbol: card.secret.symbol,
      mint: card.secret.mint,
      pool: card.secret.pool,
      launchedAt: new Date(card.secret.launchedAt * 1000).toISOString(),
      coingeckoCoinId: card.secret.coingeckoCoinId,
    });
    assert.equal(
      a.reveal.links.geckoterminalToken,
      `https://www.geckoterminal.com/solana/tokens/${card.secret.mint}`,
    );
    assert.equal(
      a.reveal.links.geckoterminalPool,
      `https://www.geckoterminal.com/solana/pools/${card.secret.pool}`,
    );
    assert.equal(a.reveal.links.coingecko === null, card.secret.coingeckoCoinId === null);
    assert.ok(a.description.includes(card.secret.mint) && a.description.includes(card.secret.pool));
    assert.ok(a.description.includes(ATTRIBUTION.onchain.text));
    assert.match(a.description, /does not mean safe/);
    const v = a.reveal.verification;
    assert.ok(v.metaMatches && v.leafMatches && v.rootMatches);
    assert.equal(v.recomputedRoot, fx.set.root);
    assert.equal(v.onchain, null);
    assert.match(a.icon, /reveal=1/);
    assert.equal(
      a.links.actions.filter((l) => l.label === "Coin on CoinGecko").length,
      card.secret.coingeckoCoinId ? 1 : 0,
    );
  });

  test("the CoinGecko coin link appears only when the pool has a coin id", async () => {
    const { req, fx } = setup();
    const start = Date.parse(`${challengeStart(fx.set)}T00:00:00Z`);
    let withId = 0;
    let without = 0;
    for (let k = 0; k < 6; k++) {
      const day = dayOf(start + k * DAY_MS);
      const a = (await (await req(`/api/actions/daily/reveal?day=${day}`)).json()) as {
        reveal: { token: { coingeckoCoinId: string | null }; links: { coingecko: string | null } };
      };
      if (a.reveal.token.coingeckoCoinId) {
        withId++;
        assert.equal(
          a.reveal.links.coingecko,
          `https://www.coingecko.com/en/coins/${a.reveal.token.coingeckoCoinId}`,
        );
      } else {
        without++;
        assert.equal(a.reveal.links.coingecko, null);
      }
    }
    assert.equal(withId, 1);
    assert.equal(without, 5);
  });

  test("reveal links resolve to GeckoTerminal and the app", async () => {
    const { post, fx } = setup();
    const pick = dailyPick(fx.set, YESTERDAY);
    const card = pick && fx.cards[pick.leafIndex];
    assert.ok(card);
    const link = async (to: string) =>
      (await (
        await post(`/api/actions/daily/reveal/link?day=${YESTERDAY}&to=${to}`, { account: PLAYER })
      ).json()) as {
        type: string;
        externalLink: string;
      };
    assert.deepEqual(await link("token"), {
      type: "external-link",
      externalLink: `https://www.geckoterminal.com/solana/tokens/${card.secret.mint}`,
    });
    assert.equal(
      (await link("pool")).externalLink,
      `https://www.geckoterminal.com/solana/pools/${card.secret.pool}`,
    );
    assert.equal((await link("app")).externalLink, `${APP}/daily?day=${YESTERDAY}`);
    const bad = await post(`/api/actions/daily/reveal/link?day=${YESTERDAY}&to=evil`, {
      account: PLAYER,
    });
    assert.equal(bad.status, 400);
  });

  test("days before the challenge started have no reveal", async () => {
    const { req } = setup();
    const res = await req("/api/actions/daily/reveal?day=2026-12-10");
    assert.equal(res.status, 404);
  });
});

describe("deterministic daily card", () => {
  test("the card of a day is a pure function of the published set", () => {
    const a = makeFixture(PUBLISHED);
    const b = makeFixture(PUBLISHED);
    for (const day of ["2026-12-11", "2026-12-15", TODAY])
      assert.deepEqual(dailyPick(a.set, day), dailyPick(b.set, day));
  });

  test("starts the UTC day after publication and plays every card exactly once", () => {
    const { set } = makeFixture(PUBLISHED);
    assert.equal(challengeStart(set), "2026-12-11");
    assert.equal(dailyPick(set, "2026-12-10"), null);
    assert.equal(dailyPick(set, "2026-12-11")?.number, 1);
    const start = Date.parse("2026-12-11T00:00:00Z");
    const cycle = Array.from(
      { length: set.leafCount },
      (_, k) => dailyPick(set, dayOf(start + k * DAY_MS))?.leafIndex,
    );
    assert.deepEqual(
      [...cycle].sort((a, b) => (a as number) - (b as number)),
      Array.from({ length: set.leafCount }, (_, i) => i),
    );
    assert.equal(dailyPick(set, dayOf(start + set.leafCount * DAY_MS)), null, "no wrap-around");
  });

  test("the order follows the root, not the operator", () => {
    const order = dailyOrder("ab".repeat(32), 64);
    assert.deepEqual(order, dailyOrder("ab".repeat(32), 64));
    assert.notDeepEqual(order, dailyOrder("ac".repeat(32), 64));
    assert.notDeepEqual(
      order,
      Array.from({ length: 64 }, (_, i) => i),
    );
  });

  test("a later publish (devnet publishedAt) moves the start day", async () => {
    const fx = makeFixture(PUBLISHED);
    const onchain: OnchainReader = {
      cardSet: async () => ({
        address: "11111111111111111111111111111111",
        root: fx.set.root,
        leafCount: fx.set.leafCount,
        publishedAt: Date.parse("2026-12-20T01:00:00Z") / 1000,
        kind: "Practice",
      }),
    };
    const { req } = setup({ onchain });
    const a = (await (await req("/api/actions/daily")).json()) as { disabled?: boolean };
    assert.equal(a.disabled, true, "a set published today starts tomorrow");
  });

  test("a set that does not match devnet is refused; a missing one is not played", async () => {
    const fx = makeFixture(PUBLISHED);
    const mismatch: OnchainReader = {
      cardSet: async () => ({
        address: "11111111111111111111111111111111",
        root: "00".repeat(32),
        leafCount: fx.set.leafCount,
        publishedAt: PUBLISHED,
        kind: "Practice",
      }),
    };
    assert.equal((await setup({ onchain: mismatch }).req("/api/actions/daily")).status, 503);
    const missing: OnchainReader = { cardSet: async () => null };
    const a = (await (await setup({ onchain: missing }).req("/api/actions/daily")).json()) as {
      disabled?: boolean;
    };
    assert.equal(a.disabled, true);
  });

  test("with a matching devnet set the reveal reports the onchain root", async () => {
    const fx = makeFixture(PUBLISHED);
    const onchain: OnchainReader = {
      cardSet: async () => ({
        address: "11111111111111111111111111111111",
        root: fx.set.root,
        leafCount: fx.set.leafCount,
        publishedAt: PUBLISHED,
        kind: "Practice",
      }),
    };
    const a = (await (await setup({ onchain }).req("/api/actions/daily/reveal")).json()) as {
      reveal: { verification: { onchain: { matches: boolean; explorer: string } } };
    };
    assert.equal(a.reveal.verification.onchain.matches, true);
    assert.match(a.reveal.verification.onchain.explorer, /cluster=devnet/);
  });
});

describe("card image", () => {
  test("PNG for the icon, square and wide", async () => {
    const { req } = setup();
    for (const [q, w, h] of [
      ["", 1080, 1080],
      ["&layout=wide", 1200, 630],
    ] as const) {
      const res = await req(`/api/actions/daily/image.png?day=${TODAY}${q}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "image/png");
      const png = Buffer.from(await res.arrayBuffer());
      assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      assert.equal(png.readUInt32BE(16), w);
      assert.equal(png.readUInt32BE(20), h);
      assert.ok(png.length > 10_000, "the PNG has rendered content");
    }
  });

  test("the card carries the CoinGecko attribution and the card facts", async () => {
    const { req } = setup();
    const svg = await (await req(`/api/actions/daily/image.svg?day=${TODAY}`)).text();
    assert.ok(svg.startsWith("<svg"));
    assert.ok(svg.includes(ATTRIBUTION.onchain.text), "GeckoTerminal attribution");
    assert.ok(svg.includes(ATTRIBUTION.api.text), "CoinGecko API attribution");
    assert.match(svg, /RUG or RUN\?/);
    assert.match(svg, /Volume day 1/);
    assert.match(svg, /Hours with trades/);
    assert.match(svg, /\d+ of 25/);
    assert.doesNotMatch(svg, /of 24|hour 24/);
    // The x axis ends at the last candle of the chart (hours since the first candle).
    assert.match(svg, />hour 23</);
  });

  test("a closed day's reveal image names the token, escaped", async () => {
    const { req, fx } = setup();
    const pick = dailyPick(fx.set, YESTERDAY);
    const card = pick && fx.cards[pick.leafIndex];
    assert.ok(card);
    card.reveal.name = `<script>&"x"</script>`;
    const svg = await (await req(`/api/actions/daily/image.svg?day=${YESTERDAY}&reveal=1`)).text();
    assert.ok(svg.includes("&lt;script&gt;&amp;&quot;x&quot;&lt;/script&gt;"));
    assert.ok(!svg.includes("<script>"));
    assert.ok(svg.includes(`${card.secret.label}: `));
  });
});

describe("security", () => {
  test("a set plays each card once: after leafCount days there is no challenge, never a revealed card again", async () => {
    // 6 cards, challenge started 2026-12-11, today is day 10: every card has been played and
    // revealed. Wrapping around (order[k % leafCount]) would replay a card whose answer is public.
    const s = setup({ n: 6 });
    const start = Date.parse(`${challengeStart(s.fx.set)}T00:00:00Z`);
    assert.equal(dailyPick(s.fx.set, dayOf(start + 5 * DAY_MS))?.number, 6);
    assert.equal(dailyPick(s.fx.set, dayOf(start + 6 * DAY_MS)), null);
    assert.equal(dailyPick(s.fx.set, TODAY), null);
    const get = (await (await s.req("/api/actions/daily")).json()) as {
      disabled?: boolean;
      error?: { message: string };
    };
    assert.equal(get.disabled, true);
    assert.match(get.error?.message ?? "", /every card/i);
    const post = await s.post(`/api/actions/daily?side=rug&day=${TODAY}`, { account: PLAYER });
    assert.equal(post.status, 404);
    // The last day of the set still has its reveal.
    const last = dayOf(start + 5 * DAY_MS);
    assert.equal((await s.req(`/api/actions/daily/reveal?day=${last}`)).status, 200);
  });

  test("no open day plays the same leaf as a closed day", () => {
    const { set } = makeFixture(PUBLISHED, 6);
    const start = Date.parse(`${challengeStart(set)}T00:00:00Z`);
    const seen = new Set<number>();
    for (let k = 0; k < 40; k++) {
      const p = dailyPick(set, dayOf(start + k * DAY_MS));
      if (!p) continue;
      assert.ok(!seen.has(p.leafIndex), `day ${k} replays leaf ${p.leafIndex}`);
      seen.add(p.leafIndex);
    }
    assert.equal(seen.size, 6);
  });

  test("picks close 2 minutes before the reveal, so no pick tx can be signed after it", async () => {
    // A tx built at 23:59:30 carries a blockhash valid for ~60-90 s: signed after 00:00 with the
    // answer in hand, its memo would still say day D.
    const late = Date.parse(`${TODAY}T23:58:30Z`);
    const s = setup({ now: late });
    const res = await s.post(`/api/actions/daily?side=rug&day=${TODAY}`, { account: PLAYER });
    assert.equal(res.status, 409);
    assert.match(((await res.json()) as { message: string }).message, /23:58 UTC/);
    const get = (await (await s.req("/api/actions/daily")).json()) as { disabled?: boolean };
    assert.equal(get.disabled, true);
    const early = setup({ now: Date.parse(`${TODAY}T23:57:59Z`) });
    const ok = await early.post(`/api/actions/daily?side=rug&day=${TODAY}`, { account: PLAYER });
    assert.equal(ok.status, 200);
  });

  test("without PUBLIC_API_URL, responses built from the Host header are never publicly cached", async () => {
    const s = setup({ publicUrl: null });
    const host = { headers: { Host: "evil.example" } };
    for (const path of ["/api/actions/daily", `/api/actions/daily/reveal?day=${YESTERDAY}`]) {
      const res = await s.app.request(`http://evil.example${path}`, host);
      assert.equal(res.status, 200, path);
      const cc = res.headers.get("cache-control") ?? "";
      assert.doesNotMatch(cc, /public/, `${path}: ${cc}`);
      assert.match(cc, /private|no-store/);
    }
    // With PUBLIC_API_URL the links ignore the Host header and stay cacheable.
    const fixed = setup();
    const res = await fixed.app.request("http://evil.example/api/actions/daily", host);
    const body = (await res.json()) as { icon: string };
    assert.ok(body.icon.startsWith(API));
    assert.match(res.headers.get("cache-control") ?? "", /public/);
  });

  test("POST bodies over 4 KiB are refused before parsing", async () => {
    const s = setup();
    const big = JSON.stringify({ account: PLAYER, pad: "x".repeat(64 * 1024) });
    for (const path of [
      `/api/actions/daily?side=rug&day=${TODAY}`,
      `/api/actions/daily/open?day=${TODAY}`,
      `/api/actions/daily/reveal/link?day=${YESTERDAY}&to=app`,
    ]) {
      const res = await s.post(path, big);
      assert.equal(res.status, 413, path);
      assertActionHeaders(res);
      assert.equal(typeof ((await res.json()) as { message: string }).message, "string");
    }
  });

  test("uncached PNG renders are rate limited; cached ones are not", async () => {
    const s = setup({ rendersPerMinute: 1, n: 16 });
    const a = await s.req(`/api/actions/daily/image.png?day=2026-12-12&layout=wide`);
    assert.equal(a.status, 200);
    const b = await s.req(`/api/actions/daily/image.png?day=2026-12-13&layout=wide`);
    assert.equal(b.status, 503);
    assert.ok(Number(b.headers.get("retry-after")) > 0);
    assertActionHeaders(b);
    const again = await s.req(`/api/actions/daily/image.png?day=2026-12-12&layout=wide`);
    assert.equal(again.status, 200, "a rendered image is served from the cache");
  });

  test("a pick for a future day says it has not opened yet; a past day says closed", async () => {
    const s = setup();
    const future = await s.post("/api/actions/daily?side=rug&day=2026-12-21", { account: PLAYER });
    assert.equal(future.status, 409);
    const fm = ((await future.json()) as { message: string }).message;
    assert.match(fm, /has not opened yet/);
    assert.match(fm, /00:00 UTC on 2026-12-21/);
    assert.doesNotMatch(fm, /closed/);
    const past = await s.post(`/api/actions/daily?side=rug&day=${YESTERDAY}`, { account: PLAYER });
    assert.equal(past.status, 409);
    assert.match(((await past.json()) as { message: string }).message, /has closed/);
  });

  test("CardSet reads: one RPC call per burst, and a failed refresh serves the last good value", async () => {
    let t = 0;
    let calls = 0;
    let failing = false;
    const set = {
      address: "11111111111111111111111111111111",
      root: "ab".repeat(32),
      leafCount: 16,
      publishedAt: PUBLISHED,
      kind: "Practice" as const,
    };
    const reader = cachedCardSetReader(
      async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 5));
        if (failing) throw new Error("HTTP error (429)");
        return set;
      },
      { ttlMs: 1000, staleMs: 5000, now: () => t },
    );
    await Promise.all(Array.from({ length: 50 }, () => reader.cardSet(4)));
    assert.equal(calls, 1, "concurrent misses share one call");
    t = 2000;
    failing = true;
    const burst = await Promise.all(Array.from({ length: 50 }, () => reader.cardSet(4)));
    assert.ok(
      burst.every((v) => v === set),
      "stale value served during an RPC 429",
    );
    assert.equal(calls, 2);
    t = 10_000;
    await assert.rejects(reader.cardSet(4), /429/, "too stale: the error surfaces");
  });

  test("the SVG is served with a CSP that blocks scripts and nosniff", async () => {
    const s = setup();
    const res = await s.req(`/api/actions/daily/image.svg?day=${TODAY}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  });
});
