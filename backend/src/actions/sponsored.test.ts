// Daily Challenge pick with the relayer as fee payer: the player signs the memo, Beagly pays the
// devnet fee. Fixtures only: a throwaway relayer key, no network, no devnet.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  generateKeyPairSigner,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type KeyPairSigner,
  signatureBytes,
  verifySignature,
} from "@solana/kit";
import { makeFixture } from "./fixture.ts";
import { actionsApp } from "./routes.ts";
import { dailyPick } from "./source.ts";
import { MEMO_PROGRAM_ID } from "./spec.ts";
import { pickMemo } from "./tx.ts";

const NOW = Date.parse("2026-12-20T15:00:00Z");
const TODAY = "2026-12-20";
const PUBLISHED = Date.parse("2026-12-10T08:00:00Z") / 1000;
const PLAYER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const BLOCKHASH = {
  blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k",
  lastValidBlockHeight: 1000n,
};

async function setup(
  o: {
    relayer?: KeyPairSigner | null;
    maxPerDay?: number;
    perIpPerMinute?: number;
    clock?: { t: number };
  } = {},
) {
  const relayer = o.relayer === null ? undefined : (o.relayer ?? (await generateKeyPairSigner()));
  const fx = makeFixture(PUBLISHED);
  const clock = o.clock ?? { t: NOW };
  const app = actionsApp({
    source: fx.source,
    blockhash: async () => BLOCKHASH,
    publicUrl: "https://api.beagly.test",
    appUrl: "https://app.beagly.test",
    now: () => clock.t,
    ...(relayer
      ? {
          sponsor: {
            signer: relayer,
            proxyHops: 1,
            ...(o.maxPerDay === undefined ? {} : { maxPerDay: o.maxPerDay }),
            ...(o.perIpPerMinute === undefined ? {} : { perIpPerMinute: o.perIpPerMinute }),
          },
        }
      : {}),
  });
  const pick = (account = PLAYER, ip = "203.0.113.7", side = "rug") =>
    app.request(`http://localhost/api/actions/daily?side=${side}&day=${TODAY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
      body: JSON.stringify({ account }),
    });
  return { fx, relayer, pick, clock };
}

function decodeTx(b64: string) {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(b64));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  return { tx, msg };
}

const WALLETS = await Promise.all(
  Array.from({ length: 5 }, async () => (await generateKeyPairSigner()).address as string),
);
const wallet = (i: number) => WALLETS[i] as string;

/** Fee payer of a pick response, and its message. */
async function payerOf(res: Response) {
  assert.equal(res.status, 200);
  const body = (await res.json()) as { transaction: string; message: string };
  const { msg } = decodeTx(body.transaction);
  return { payer: msg.staticAccounts[0] as string, message: body.message };
}
async function assertSelfPay(res: Response, account: string) {
  const { payer, message } = await payerOf(res);
  assert.equal(payer, account, "over a sponsor limit the player pays the fee");
  assert.match(message, /you pay/i);
}
async function assertSponsored(res: Response, account: string) {
  const { payer } = await payerOf(res);
  assert.notEqual(payer, account, "the relayer pays the fee");
}

describe("sponsored Daily pick (relayer pays the fee)", () => {
  test("fee payer = relayer, signed by it; the player signs the memo; nothing else in the tx", async () => {
    const { pick, relayer, fx } = await setup();
    assert.ok(relayer);
    const res = await pick();
    assert.equal(res.status, 200);
    const body = (await res.json()) as { transaction: string; message: string };
    const { tx, msg } = decodeTx(body.transaction);
    assert.equal(msg.version, "legacy");
    assert.equal(msg.header.numSignerAccounts, 2);
    assert.equal(msg.staticAccounts[0], relayer.address, "fee payer is the relayer");
    assert.equal(msg.staticAccounts[1], PLAYER);
    assert.deepEqual(
      [...msg.staticAccounts].sort(),
      [relayer.address, PLAYER, MEMO_PROGRAM_ID].sort(),
    );
    assert.equal(msg.lifetimeToken, BLOCKHASH.blockhash);
    // Exactly the memo instruction, with the player as its only (signer) account.
    assert.equal(msg.instructions.length, 1);
    const ix = msg.instructions[0];
    assert.ok(ix);
    assert.equal(msg.staticAccounts[ix.programAddressIndex], MEMO_PROGRAM_ID);
    assert.deepEqual(
      (ix.accountIndices ?? []).map((i) => msg.staticAccounts[i]),
      [PLAYER],
    );
    const p = dailyPick(fx.set, TODAY);
    assert.ok(p);
    const memo = new TextDecoder().decode(Uint8Array.from(ix.data ?? []));
    assert.equal(
      memo,
      pickMemo({
        account: PLAYER,
        day: TODAY,
        setId: fx.set.setId,
        leafIndex: p.leafIndex,
        root: fx.set.root,
        side: "rug",
      }),
    );
    // Relayer signature present and valid over the message; the player's slot is still empty.
    const sigs = tx.signatures as Record<string, Uint8Array | null>;
    assert.deepEqual(Object.keys(sigs).sort(), [relayer.address, PLAYER].sort());
    assert.equal(sigs[PLAYER], null);
    const sig = sigs[relayer.address];
    assert.ok(sig);
    assert.ok(
      await verifySignature(relayer.keyPair.publicKey, signatureBytes(sig), tx.messageBytes),
    );
    assert.match(body.message, /no SOL/i);
  });

  test("without a relayer the pick stays player-pays and unsigned", async () => {
    const { pick } = await setup({ relayer: null });
    const res = await pick();
    assert.equal(res.status, 200);
    const { tx, msg } = decodeTx(((await res.json()) as { transaction: string }).transaction);
    assert.equal(msg.staticAccounts[0], PLAYER);
    assert.deepEqual(Object.keys(tx.signatures), [PLAYER]);
  });

  test("a wallet gets 3 sponsored builds per UTC day, then pays its own fee; other wallets unaffected", async () => {
    const { pick } = await setup();
    for (let i = 0; i < 3; i++)
      await assertSponsored(await pick(PLAYER, `198.51.100.${i}`), PLAYER);
    await assertSelfPay(await pick(PLAYER, "198.51.100.9", "run"), PLAYER);
    await assertSponsored(await pick(wallet(1), "198.51.100.10"), wallet(1));
  });

  test("the per-wallet count resets on the next UTC day in the same process", async () => {
    const clock = { t: NOW };
    const fx = makeFixture(PUBLISHED);
    const relayer = await generateKeyPairSigner();
    const app = actionsApp({
      source: fx.source,
      blockhash: async () => BLOCKHASH,
      publicUrl: "https://api.beagly.test",
      appUrl: "https://app.beagly.test",
      now: () => clock.t,
      sponsor: { signer: relayer, proxyHops: 1 },
    });
    const pickOn = (day: string, ip: string) =>
      app.request(`http://localhost/api/actions/daily?side=rug&day=${day}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
        body: JSON.stringify({ account: PLAYER }),
      });
    for (let i = 0; i < 3; i++) await assertSponsored(await pickOn(TODAY, `192.0.2.${i}`), PLAYER);
    await assertSelfPay(await pickOn(TODAY, "192.0.2.50"), PLAYER);
    clock.t = NOW + 24 * 3_600_000;
    await assertSponsored(await pickOn("2026-12-21", "192.0.2.51"), PLAYER);
  });

  test("per IP per minute limit: the player pays, and other IPs are still sponsored", async () => {
    const { pick } = await setup({ perIpPerMinute: 2 });
    await assertSponsored(await pick(wallet(1), "203.0.113.1"), wallet(1));
    await assertSponsored(await pick(wallet(2), "203.0.113.1"), wallet(2));
    await assertSelfPay(await pick(wallet(3), "203.0.113.1"), wallet(3));
    await assertSponsored(await pick(wallet(4), "203.0.113.2"), wallet(4));
  });

  test("global daily cap: the player pays, told so in the message", async () => {
    const { pick } = await setup({ maxPerDay: 2 });
    await assertSponsored(await pick(wallet(1), "203.0.113.1"), wallet(1));
    await assertSponsored(await pick(wallet(2), "203.0.113.2"), wallet(2));
    await assertSelfPay(await pick(wallet(3), "203.0.113.3"), wallet(3));
  });

  test("requests refused before the build (bad side, closed picks) do not use the budget", async () => {
    const { pick } = await setup({ maxPerDay: 1 });
    assert.equal((await pick(PLAYER, "203.0.113.1", "maybe")).status, 400);
    assert.equal((await pick("not-an-address", "203.0.113.1")).status, 400);
    await assertSponsored(await pick(PLAYER, "203.0.113.1"), PLAYER);
  });

  test("a wallet over its limit does not use the IP budget", async () => {
    const { pick } = await setup({ perIpPerMinute: 4 });
    for (let i = 0; i < 3; i++) await assertSponsored(await pick(PLAYER, "203.0.113.9"), PLAYER);
    await assertSelfPay(await pick(PLAYER, "203.0.113.9"), PLAYER);
    await assertSponsored(await pick(wallet(1), "203.0.113.9"), wallet(1));
  });

  test("picks still close at 23:58 UTC when sponsored", async () => {
    const { pick } = await setup({ clock: { t: Date.parse("2026-12-20T23:58:30Z") } });
    assert.equal((await pick()).status, 409);
  });
});
