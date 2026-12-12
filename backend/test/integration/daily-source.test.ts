// The Daily Challenge against the real dataset: the published Practice set in Postgres
// (read-only) and its CardSet account on Solana devnet (read-only RPC). Skipped with the reason
// when Postgres or a published Practice set is not there.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addressBytes, cardMetaHash, leafHash, rootFromProof } from "@beagly/shared";
import type { Address } from "@solana/kit";
import { dbDailySource } from "../../src/actions/db-source.ts";
import { rpcCardSetReader } from "../../src/actions/onchain.ts";
import { actionsApp } from "../../src/actions/routes.ts";
import { addDays, dayOf, type PracticeSet } from "../../src/actions/source.ts";
import { openDb, type Sql } from "../../src/data/db.ts";

const url = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const rpc = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const un = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

// Not sent anywhere: these tests never build a pick transaction.
const BLOCKHASH = {
  blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k",
  lastValidBlockHeight: 1000n,
};

const dailySetId = process.env.DAILY_SET_ID ? Number(process.env.DAILY_SET_ID) : null;
let sql: Sql;
let skip: string | false = false;
let set: PracticeSet | null = null;

before(async () => {
  try {
    sql = openDb(url, "dataset", { readOnly: true });
    if (dailySetId === null) skip = "DAILY_SET_ID is not set";
    else {
      set = await dbDailySource(sql, dailySetId).set();
      if (!set)
        skip = `DAILY_SET_ID ${dailySetId} is not a published Practice set in dataset.card_sets`;
    }
  } catch (e) {
    skip = `local Postgres not reachable (${(e as Error).message})`;
  }
});
after(async () => {
  await sql?.end();
});

test("the DAILY_SET_ID Practice set, its cards and reveals verify against its root", async (t) => {
  if (skip || !set) return t.skip(skip || "no set");
  const src = dbDailySource(sql, dailySetId as number);
  for (const i of [0, 1, set.leafCount - 1]) {
    const card = await src.card(set.setId, i);
    assert.ok(card, `card ${i}`);
    const r = await src.reveal(set.setId, i);
    assert.ok(r, `reveal ${i}`);
    const meta = cardMetaHash(
      addressBytes(r.mint as Address),
      addressBytes(r.pool as Address),
      un(r.snapshotSha256),
      set.ruleCode,
    );
    assert.equal(hex(meta), r.metaHash);
    assert.equal(hex(leafHash(set.setId, i, r.outcome, meta, un(r.salt))), r.leafHash);
    assert.equal(hex(rootFromProof(un(r.leafHash), i, r.proof.map(un))), set.root);
    // Nothing that names the token is in the card-safe data.
    const s = JSON.stringify(card);
    for (const v of [r.mint, r.pool, r.symbol]) assert.ok(!s.includes(v), `card ${i} leaks ${v}`);
  }
  assert.equal(await src.card(set.setId, set.leafCount), null);
});

test("devnet CardSet matches the database set, and the Blink serves a playable card", async (t) => {
  if (skip || !set) return t.skip(skip || "no set");
  const oc = await rpcCardSetReader(rpc, undefined).cardSet(set.setId);
  assert.ok(oc, "CardSet on devnet");
  assert.equal(oc.kind, "Practice");
  assert.equal(oc.root, set.root);
  assert.equal(oc.leafCount, set.leafCount);
  // Play the day after the publish day (the first day of the challenge).
  const day = addDays(dayOf(oc.publishedAt * 1000), 1);
  const now = Date.parse(`${day}T12:00:00Z`);
  const app = actionsApp({
    source: dbDailySource(sql, dailySetId as number),
    onchain: rpcCardSetReader(rpc, undefined),
    blockhash: async () => BLOCKHASH,
    appUrl: "http://localhost:3000",
    now: () => now,
  });
  const res = await app.request(`http://localhost/api/actions/daily?day=${day}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    disabled?: boolean;
    links?: { actions: { label: string }[] };
  };
  assert.notEqual(body.disabled, true, JSON.stringify(body));
  assert.deepEqual(
    body.links?.actions.map((a) => a.label),
    ["RUG", "RUN"],
  );
  // The reveal of that day is refused until it closes, then served with a matching root.
  assert.equal(
    (await app.request(`http://localhost/api/actions/daily/reveal?day=${day}`)).status,
    403,
  );
  const later = actionsApp({
    source: dbDailySource(sql, dailySetId as number),
    onchain: rpcCardSetReader(rpc, undefined),
    blockhash: async () => BLOCKHASH,
    appUrl: "http://localhost:3000",
    now: () => now + 86_400_000,
  });
  const rev = await later.request(`http://localhost/api/actions/daily/reveal?day=${day}`);
  assert.equal(rev.status, 200);
  assert.match(await rev.text(), /matches|on Solana devnet/i);
});
