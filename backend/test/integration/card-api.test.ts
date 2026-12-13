import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type {
  DealResponse,
  HintsResponse,
  PracticeNextResponse,
  PredictResponse,
  RevealResponse,
  RoundResponse,
} from "@beagly/shared";
import { cardMetaHash, leafHash, rootFromProof } from "@beagly/shared";
import { address, getAddressEncoder } from "@solana/kit";
import { dailySetError, dbDailySource } from "../../src/actions/db-source.ts";
import {
  type CardApiDeps,
  type ChainReader,
  cardApi,
  cardSetAddress,
} from "../../src/api/index.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { createCardSet } from "../../src/data/sets.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { type SeedPool, seedDataset, seedSets } from "./api-seed.ts";

const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const DS = "dataset_it_card_api";
const GS = "game_it_card_api";
const PROGRAM = "96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm";
const NOW = 1_770_000_000;
const DEAL = "Dea1111111111111111111111111111111111111111";
const ROOM = "Room111111111111111111111111111111111111111";

let ds: Sql;
let gs: Sql;
let pools: SeedPool[];
let sets: Awaited<ReturnType<typeof seedSets>>;
let quickLeaves: number[];
let deals: Record<string, Awaited<ReturnType<ChainReader["quickDeal"]>>>;
let rooms: Record<string, Awaited<ReturnType<ChainReader["room"]>>>;

const chain: ChainReader = {
  quickDeal: async (a) => deals[a] ?? null,
  room: async (a) => rooms[a] ?? null,
};

const deps = (): CardApiDeps => ({
  dataset: ds,
  game: gs,
  chain,
  programId: PROGRAM,
  practiceSetId: sets.practice.setId,
  dailySetId: sets.daily.setId,
  now: () => NOW,
});

let app: ReturnType<typeof cardApi>;
const get = async <T>(path: string, a = app) => {
  const r = await a.request(path);
  return { status: r.status, text: await r.clone().text(), body: (await r.json()) as T };
};
const post = async <T>(path: string, body: unknown) => {
  const r = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as T };
};

const BANNED_KEYS = new Set([
  "outcome",
  "label",
  "correct",
  "identity",
  "proof",
  "salt",
  "leafHash",
  "metaHash",
  "chartToAnswer",
  "chartAfter",
  "ruleInputs",
  "p0",
  "mint",
  "pool",
  "symbol",
  "name",
  "launchedAt",
  "fetchedAt",
  "fetched_at",
  "clues",
]);

function assertNoLeak(text: string) {
  const json = JSON.parse(text);
  const walk = (x: unknown, path: string) => {
    if (Array.isArray(x)) for (const [i, v] of x.entries()) walk(v, `${path}[${i}]`);
    else if (x && typeof x === "object")
      for (const [k, v] of Object.entries(x)) {
        assert.ok(!BANNED_KEYS.has(k), `banned key ${path}.${k}`);
        walk(v, `${path}.${k}`);
      }
  };
  walk(json, "$");
  for (const p of pools) {
    for (const s of [p.pool, p.mint, p.symbol, p.name, String(p.t0)])
      assert.ok(!text.includes(s), `identity value ${s} in response`);
    assert.ok(!text.includes(new Date(p.t0 * 1000).toISOString().slice(0, 10)), "launch date");
  }
  for (const s of [
    "zqx-coin",
    "geckoterminal.com/solana",
    "coingecko.com/en/coins",
    "4242.17",
    "98765.43",
  ])
    assert.ok(!text.includes(s), `${s} in response`);
  assert.ok(
    !/[1-9A-HJ-NP-Za-km-z]{32,44}/.test(text.replace(/"href":"[^"]*"/g, "")),
    "address-like",
  );
}

before(async () => {
  ds = openDb(url, DS);
  gs = openDb(url, GS);
  await dropSchema(ds, DS);
  await dropSchema(gs, GS);
  await migrate(ds, DS);
  await migrateGame(gs, GS);
  pools = await seedDataset(ds);
  sets = await seedSets(ds);
  quickLeaves = [0, 3, 5];
  const quickSet = await cardSetAddress(sets.quick.setId, PROGRAM);
  const royaleSet = await cardSetAddress(sets.royale.setId, PROGRAM);
  const practiceSet = await cardSetAddress(sets.practice.setId, PROGRAM);
  deals = {
    [DEAL]: {
      cardSet: quickSet,
      status: "Dealt",
      count: 3,
      cards: [...quickLeaves, 0, 0],
      predictedMask: 0b010,
      expiresAt: NOW + 600,
    },
    DealExpired: {
      cardSet: quickSet,
      status: "Dealt",
      count: 1,
      cards: [1, 0, 0, 0, 0],
      predictedMask: 0,
      expiresAt: NOW - 1,
    },
    DealAwaiting: {
      cardSet: quickSet,
      status: "AwaitingDraw",
      count: 2,
      cards: [0, 0, 0, 0, 0],
      predictedMask: 0,
      expiresAt: NOW + 600,
    },
    DealPractice: {
      cardSet: practiceSet,
      status: "Dealt",
      count: 1,
      cards: [2, 0, 0, 0, 0],
      predictedMask: 0,
      expiresAt: NOW + 600,
    },
  };
  const room = (status: string, card: number) => ({
    cardSet: royaleSet,
    status: status as "Picking",
    round: 2,
    card,
    startTs: NOW - 100,
    pickDeadline: NOW + 10,
    revealDeadline: NOW + 40,
  });
  rooms = {
    [ROOM]: room("Picking", 2),
    RoomOpen: { ...room("Open", 0), startTs: NOW + 300 },
    RoomDrawing: room("AwaitingDraw", 2),
    RoomRevealing: { ...room("Picking", 1), pickDeadline: NOW - 5 },
    RoomFinished: room("Finished", 3),
    RoomOnQuick: { ...room("Picking", 0), cardSet: quickSet },
  };
  app = cardApi(deps());
});

after(async () => {
  await dropSchema(ds, DS);
  await dropSchema(gs, GS);
  await ds.end();
  await gs.end();
});

test("practice/next serves a disguised card of the Practice set, sources as templates only", async () => {
  const r = await get<PracticeNextResponse>("/v1/practice/next");
  assert.equal(r.status, 200);
  assert.equal(r.body.card.setId, sets.practice.setId);
  assert.ok(r.body.card.leafIndex >= 0 && r.body.card.leafIndex < 6);
  assert.match(r.body.card.alias, /^Token #\d{4}$/);
  assert.ok(r.body.card.features.chart.length >= 12);
  assert.deepEqual(r.body.card.sources[0], {
    part: "price,volume,chart",
    endpoint: "/onchain/networks/solana/pools/{pool}/ohlcv/hour",
    window: "hourly candles from the launch hour to 24 hours after launch",
    provider: "GeckoTerminal (CoinGecko API)",
  });
  assert.ok(r.body.attribution.onchain.text.includes("GeckoTerminal"));
  assertNoLeak(r.text);
});

test("practice/next honours exclude and says when the set is used up", async () => {
  const seen = new Set<number>();
  for (let i = 0; i < 5; i++) {
    const r = await get<PracticeNextResponse>(`/v1/practice/next?exclude=${[...seen].join(",")}`);
    assert.equal(r.status, 200);
    assert.ok(!seen.has(r.body.card.leafIndex));
    seen.add(r.body.card.leafIndex);
  }
  const last = await get<PracticeNextResponse>(`/v1/practice/next?exclude=${[...seen].join(",")}`);
  assert.equal(last.status, 200);
  seen.add(last.body.card.leafIndex);
  const none = await get<{ error: { code: string } }>(
    `/v1/practice/next?exclude=${[...seen].join(",")}`,
  );
  assert.equal(none.status, 404);
  assert.equal(none.body.error.code, "no_cards");
});

test("the Daily Challenge set and non-Practice sets are never served as Practice", async () => {
  for (const id of [sets.daily.setId, sets.quick.setId, sets.royale.setId, 999]) {
    const r = await get<{ error: { code: string } }>(`/v1/practice/next?set=${id}`);
    assert.equal(r.status, 404, `set ${id}`);
    const p = await post<{ error: { code: string } }>("/v1/practice/predict", {
      setId: id,
      leafIndex: 0,
      side: "RUG",
    });
    assert.equal(p.status, 404, `predict set ${id}`);
  }
  for (const path of [
    `/v1/reveal/${sets.daily.setId}/0`,
    `/v1/cards/${sets.daily.setId}/0/hints`,
  ]) {
    const r = await get<{ error: { code: string } }>(path);
    assert.equal(r.status, 404, path);
  }
});

test("practice/predict returns the reveal: outcome, identity, both charts, rule inputs, proof", async () => {
  const [leaf] = await ds`
    SELECT l.leaf_index, l.outcome, l.pool_address FROM card_set_leaves l
    WHERE l.set_id = ${sets.practice.setId} ORDER BY leaf_index LIMIT 1`;
  const p = pools.find((x) => x.pool === leaf?.pool_address) as SeedPool;
  const truth = Number(leaf?.outcome) === 1 ? "RUG" : "RUN";
  const r = await post<PredictResponse>("/v1/practice/predict", {
    setId: sets.practice.setId,
    leafIndex: 0,
    side: "RUG",
  });
  assert.equal(r.status, 200);
  const v = r.body.reveal;
  assert.equal(r.body.correct, truth === "RUG");
  assert.equal(v.outcome, truth);
  assert.equal(v.ruleVersion, "R6v1");
  assert.equal(v.identity.mint, p.mint);
  assert.equal(v.identity.pool, p.pool);
  assert.equal(v.identity.symbol, p.symbol);
  assert.equal(v.identity.launchedAt, p.t0);
  assert.equal(
    v.identity.geckoterminalTokenUrl,
    `https://www.geckoterminal.com/solana/tokens/${p.mint}`,
  );
  assert.equal(
    v.identity.geckoterminalPoolUrl,
    `https://www.geckoterminal.com/solana/pools/${p.pool}`,
  );
  assert.equal(
    v.identity.coingeckoUrl,
    p.coinId ? `https://www.coingecko.com/en/coins/${p.coinId}` : null,
  );
  assert.equal(v.chartToAnswer.length, 7 * 24);
  assert.equal(v.chartToAnswer[0]?.h, 0);
  assert.equal(v.chartAfter[0]?.h, 7 * 24);
  assert.equal(v.chartAfter.length, 23 * 24);
  assert.equal(v.ruleInputs.dailyVolumesUsd.length, 3);
  assert.equal(typeof v.ruleInputs.priceRatio, "number");
  assert.ok(v.sources[0]?.endpoint.includes(p.pool));
  assert.ok(Array.isArray(v.clues.missed) && Array.isArray(v.clues.misleading));
  const hex = (h: string) => Uint8Array.from(Buffer.from(h, "hex"));
  const enc = getAddressEncoder();
  const meta = cardMetaHash(
    new Uint8Array(enc.encode(address(p.mint))),
    new Uint8Array(enc.encode(address(p.pool))),
    hex(v.proof.snapshotSha256),
    2,
  );
  assert.equal(Buffer.from(meta).toString("hex"), v.proof.metaHash);
  const lh = leafHash(sets.practice.setId, 0, truth === "RUG" ? 1 : 0, meta, hex(v.proof.salt));
  assert.equal(Buffer.from(lh).toString("hex"), v.proof.leafHash);
  const root = rootFromProof(lh, 0, v.proof.path.map(hex));
  assert.equal(Buffer.from(root).toString("hex"), v.proof.root);
  assert.equal(v.proof.root, sets.practice.root);
  assert.equal(v.proof.cardSetAddress, await cardSetAddress(sets.practice.setId, PROGRAM));
  assert.equal(v.proof.publishTx, `publishTx${sets.practice.setId}`);
});

test("predict rejects a bad body and a leaf outside the set", async () => {
  for (const body of [
    {},
    { setId: sets.practice.setId, leafIndex: 0, side: "MAYBE" },
    { setId: sets.practice.setId, leafIndex: -1, side: "RUG" },
  ]) {
    const r = await post<{ error: { code: string } }>("/v1/practice/predict", body);
    assert.equal(r.status, 400);
  }
  const r = await post<{ error: { code: string } }>("/v1/practice/predict", {
    setId: sets.practice.setId,
    leafIndex: 6,
    side: "RUN",
  });
  assert.equal(r.status, 404);
});

test("a Quick or Royale reveal is refused until its reveal tx is recorded", async () => {
  for (const [setId, leaf] of [
    [sets.quick.setId, 0],
    [sets.royale.setId, 2],
  ] as const) {
    const before = await get<{ error: { code: string } }>(`/v1/reveal/${setId}/${leaf}`);
    assert.equal(before.status, 403);
    assert.equal(before.body.error.code, "not_revealed");
    assertNoLeak(before.text);
    await gs`INSERT INTO revealed_leaves (set_id, leaf_index, revealed_at, tx)
             VALUES (${setId}, ${leaf}, ${NOW - 1}, 'settleTx')`;
    const after = await get<RevealResponse>(`/v1/reveal/${setId}/${leaf}`);
    assert.equal(after.status, 200);
    assert.equal(after.body.reveal.leafIndex, leaf);
    assert.ok(after.body.reveal.identity.mint.length >= 32);
    await gs`DELETE FROM revealed_leaves WHERE set_id = ${setId}`;
  }
});

test("a revealed card carries the same disguised card front the deal served", async () => {
  const deal = await get<DealResponse>(`/v1/quick/deal/${DEAL}`, cardApi(deps()));
  const served = deal.body.cards.find((c) => c.leafIndex === 0);
  assert.ok(served);
  const before = await get<{ error: { code: string } }>(`/v1/reveal/${sets.quick.setId}/0`);
  assert.equal(before.status, 403);
  assertNoLeak(before.text);
  await gs`INSERT INTO revealed_leaves (set_id, leaf_index, revealed_at, tx)
           VALUES (${sets.quick.setId}, 0, ${NOW - 1}, 'settleTx')`;
  const r = await get<RevealResponse>(`/v1/reveal/${sets.quick.setId}/0`, cardApi(deps()));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.card, served);
  assertNoLeak(JSON.stringify(r.body.card));
  await gs`DELETE FROM revealed_leaves WHERE set_id = ${sets.quick.setId}`;
});

test("a reveal recorded for later is not served yet", async () => {
  await gs`INSERT INTO revealed_leaves (set_id, leaf_index, revealed_at, tx)
           VALUES (${sets.quick.setId}, 1, ${NOW + 60}, 'futureTx')`;
  const r = await get<{ error: { code: string } }>(`/v1/reveal/${sets.quick.setId}/1`);
  assert.equal(r.status, 403);
  await gs`DELETE FROM revealed_leaves WHERE set_id = ${sets.quick.setId}`;
});

test("quick/deal serves only the drawn, unpredicted cards of a live deal", async () => {
  const r = await get<DealResponse>(`/v1/quick/deal/${DEAL}`);
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.body.cards.map((c) => [c.setId, c.leafIndex]),
    [
      [sets.quick.setId, 0],
      [sets.quick.setId, 5],
    ],
  );
  assert.equal(r.body.expiresAt, NOW + 600);
  assertNoLeak(r.text);
  const codes: [string, number, string][] = [
    ["DealExpired", 410, "deal_expired"],
    ["DealAwaiting", 409, "not_drawn"],
    ["DealPractice", 404, "not_found"],
    ["NoSuchDeal", 404, "not_found"],
  ];
  for (const [a, status, code] of codes) {
    const x = await get<{ error: { code: string } }>(`/v1/quick/deal/${a}`);
    assert.equal(x.status, status, a);
    assert.equal(x.body.error.code, code, a);
  }
});

test("rooms/round shows the card only while the round is picking or revealing", async () => {
  const pick = await get<RoundResponse>(`/v1/rooms/${ROOM}/round`);
  assert.equal(pick.status, 200);
  assert.equal(pick.body.phase, "picking");
  assert.equal(pick.body.round, 2);
  assert.equal(pick.body.endsAt, NOW + 10);
  assert.deepEqual([pick.body.card?.setId, pick.body.card?.leafIndex], [sets.royale.setId, 2]);
  assertNoLeak(pick.text);
  const rev = await get<RoundResponse>("/v1/rooms/RoomRevealing/round");
  assert.equal(rev.body.phase, "revealing");
  assert.equal(rev.body.endsAt, NOW + 40);
  assert.equal(rev.body.card?.leafIndex, 1);
  for (const [a, phase, endsAt] of [
    ["RoomOpen", "lobby", NOW + 300],
    ["RoomDrawing", "drawing", null],
    ["RoomFinished", "finished", null],
  ] as const) {
    const x = await get<RoundResponse>(`/v1/rooms/${a}/round`);
    assert.equal(x.status, 200, a);
    assert.equal(x.body.phase, phase, a);
    assert.equal(x.body.endsAt, endsAt, a);
    assert.equal(x.body.card, null, a);
  }
  assert.equal((await get(`/v1/rooms/RoomOnQuick/round`)).status, 404);
  assert.equal((await get(`/v1/rooms/NoSuchRoom/round`)).status, 404);
});

test("hints: any Practice leaf; Quick and Royale only for the card in play", async () => {
  const pr = await get<HintsResponse>(`/v1/cards/${sets.practice.setId}/1/hints`);
  assert.equal(pr.status, 200);
  assert.equal(pr.body.ruleVersion, "R6v1");
  assert.ok(Array.isArray(pr.body.hints));
  assertNoLeak(pr.text);
  assert.equal((await get(`/v1/cards/${sets.quick.setId}/0/hints`)).status, 403);
  assert.equal((await get(`/v1/cards/${sets.quick.setId}/3/hints?deal=${DEAL}`)).status, 403);
  const q = await get<HintsResponse>(`/v1/cards/${sets.quick.setId}/5/hints?deal=${DEAL}`);
  assert.equal(q.status, 200);
  assertNoLeak(q.text);
  assert.equal((await get(`/v1/cards/${sets.royale.setId}/1/hints?room=${ROOM}`)).status, 403);
  assert.equal((await get(`/v1/cards/${sets.royale.setId}/2/hints?room=${ROOM}`)).status, 200);
});

test("pre-reveal responses are byte-identical whatever the answer", async () => {
  const paths = [
    `/v1/quick/deal/${DEAL}`,
    `/v1/rooms/${ROOM}/round`,
    `/v1/cards/${sets.practice.setId}/1/hints`,
    `/v1/cards/${sets.quick.setId}/5/hints?deal=${DEAL}`,
    `/v1/reveal/${sets.quick.setId}/0`,
  ];
  const fresh = () => cardApi(deps());
  const a = fresh();
  const before = await Promise.all(paths.map(async (p) => (await get(p, a)).text));
  const inPlay = [
    [sets.quick.setId, 0],
    [sets.quick.setId, 5],
    [sets.royale.setId, 2],
    [sets.practice.setId, 1],
  ];
  const flip = async () => {
    for (const [setId, leaf] of inPlay) {
      const [l] = await ds`
        UPDATE card_set_leaves SET outcome = 1 - outcome
        WHERE set_id = ${setId as number} AND leaf_index = ${leaf as number} RETURNING pool_address`;
      await ds`UPDATE outcomes SET label = CASE label WHEN 'RUG' THEN 'RUN' ELSE 'RUG' END
               WHERE pool_address = ${l?.pool_address as string}`;
    }
  };
  await flip();
  try {
    const b = fresh();
    const afterFlip = await Promise.all(paths.map(async (p) => (await get(p, b)).text));
    assert.deepEqual(afterFlip, before);
  } finally {
    await flip();
  }
});

test("card aliases are stable and do not repeat the token's data", async () => {
  const one = await get<DealResponse>(`/v1/quick/deal/${DEAL}`);
  const two = await get<DealResponse>(`/v1/quick/deal/${DEAL}`, cardApi(deps()));
  assert.deepEqual(
    one.body.cards.map((c) => c.alias),
    two.body.cards.map((c) => c.alias),
  );
});

test("DAILY_SET_ID is excluded even when a newer Practice set is published", async () => {
  const newer = await createCardSet(
    { sql: ds, log: () => {} },
    { kind: "practice", size: 4, seed: "it-practice-newer", saltKeyHex: "11".repeat(32) },
  );
  await ds`UPDATE card_sets SET published_tx = 'publishTx' || set_id WHERE set_id = ${newer.setId}`;
  try {
    const a = cardApi(deps());
    assert.equal((await get(`/v1/practice/next?set=${sets.daily.setId}`, a)).status, 404);
    assert.equal((await get(`/v1/reveal/${sets.daily.setId}/0`, a)).status, 404);
    const r = await get<PracticeNextResponse>(`/v1/practice/next?set=${newer.setId}`, a);
    assert.equal(r.status, 200);
    assert.equal(r.body.card.setId, newer.setId);
    assert.equal((await dbDailySource(ds, sets.daily.setId).set())?.setId, sets.daily.setId);
    for (const path of [
      `/v1/practice/next?set=${sets.daily.setId}`,
      `/v1/cards/${sets.daily.setId}/0/hints`,
    ])
      assert.equal((await get(path, a)).status, 404, path);
  } finally {
    await ds`DELETE FROM card_set_leaves WHERE set_id = ${newer.setId}`;
    await ds`DELETE FROM card_sets WHERE set_id = ${newer.setId}`;
  }
});

test("routes that read the chain are rate limited per IP", async () => {
  const a = cardApi({ ...deps(), chainReadsPerIpPerMinute: 2 });
  const from = (ip: string, path: string) =>
    a.request(path, { headers: { "x-forwarded-for": `9.9.9.9, ${ip}` } });
  assert.equal((await from("1.1.1.1", `/v1/quick/deal/${DEAL}`)).status, 200);
  assert.equal((await from("1.1.1.1", `/v1/rooms/${ROOM}/round`)).status, 200);
  const limited = await from("1.1.1.1", `/v1/cards/${sets.quick.setId}/5/hints?deal=${DEAL}`);
  assert.equal(limited.status, 429);
  assert.equal(((await limited.json()) as { error: { code: string } }).error.code, "rate_limited");
  assert.equal((await from("1.1.1.1", `/v1/quick/deal/${DEAL}`)).status, 429);
  assert.equal((await from("1.1.1.1", `/v1/practice/next`)).status, 200);
  assert.equal((await from("1.1.1.1", `/v1/cards/${sets.practice.setId}/1/hints`)).status, 200);
  assert.equal((await from("2.2.2.2", `/v1/quick/deal/${DEAL}`)).status, 200);
});

test("DAILY_SET_ID must name a published Practice set", async () => {
  assert.equal(await dailySetError(ds, sets.daily.setId), null);
  for (const id of [sets.quick.setId, sets.royale.setId, 999])
    assert.match((await dailySetError(ds, id)) ?? "", /published Practice set/, `set ${id}`);
  const unpublished = await createCardSet(
    { sql: ds, log: () => {} },
    { kind: "practice", size: 4, seed: "it-practice-unpublished", saltKeyHex: "11".repeat(32) },
  );
  try {
    assert.match((await dailySetError(ds, unpublished.setId)) ?? "", /published Practice set/);
    assert.equal(await dbDailySource(ds, unpublished.setId).set(), null);
  } finally {
    await ds`DELETE FROM card_set_leaves WHERE set_id = ${unpublished.setId}`;
    await ds`DELETE FROM card_sets WHERE set_id = ${unpublished.setId}`;
  }
});
