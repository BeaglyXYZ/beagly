import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateKeyPairSigner,
  getBase58Decoder,
  type KeyPairSigner,
  signBytes,
} from "@solana/kit";
import { createAdminAuth } from "./auth.ts";

const sign = async (s: KeyPairSigner, message: string) =>
  getBase58Decoder().decode(
    await signBytes(s.keyPair.privateKey, new TextEncoder().encode(message)),
  );

async function setup(o: { admins?: string[]; now?: () => number } = {}) {
  const admin = await generateKeyPairSigner();
  const other = await generateKeyPairSigner();
  const admins = new Set(o.admins ?? [admin.address]);
  let t = 1_800_000_000;
  const auth = createAdminAuth({
    domain: "admin.beagly.test",
    uri: "https://admin.beagly.test",
    isAdmin: async (a) => admins.has(a),
    now: o.now ?? (() => t),
  });
  return { admin, other, admins, auth, tick: (s: number) => (t += s) };
}

test("an admin signs the challenge and gets a session that names the wallet", async () => {
  const { admin, auth } = await setup();
  const c = await auth.challenge(admin.address);
  assert.match(c.message, /admin\.beagly\.test wants you to sign in with your Solana account:/);
  assert.match(c.message, new RegExp(admin.address));
  assert.match(c.message, new RegExp(`Nonce: ${c.nonce}`));
  const s = await auth.verify(admin.address, c.message, await sign(admin, c.message));
  assert.equal(await auth.session(s.token), admin.address);
});

test("a wallet not on the onchain admin list gets no challenge", async () => {
  const { other, auth } = await setup();
  await assert.rejects(auth.challenge(other.address), /not_admin/);
});

test("a signature by another key, an edited message or a reused nonce is refused", async () => {
  const { admin, other, auth } = await setup();
  const c = await auth.challenge(admin.address);
  await assert.rejects(
    auth.verify(admin.address, c.message, await sign(other, c.message)),
    /bad_signature/,
  );
  const edited = c.message.replace("Version: 1", "Version: 2");
  await assert.rejects(
    auth.verify(admin.address, edited, await sign(admin, edited)),
    /bad_challenge/,
  );
  await auth.verify(admin.address, c.message, await sign(admin, c.message));
  await assert.rejects(
    auth.verify(admin.address, c.message, await sign(admin, c.message)),
    /bad_challenge/,
  );
});

test("an expired challenge or session is refused, and removing the admin ends the session", async () => {
  const { admin, admins, auth, tick } = await setup();
  const c = await auth.challenge(admin.address);
  tick(301);
  await assert.rejects(
    auth.verify(admin.address, c.message, await sign(admin, c.message)),
    /bad_challenge/,
  );
  const c2 = await auth.challenge(admin.address);
  const s = await auth.verify(admin.address, c2.message, await sign(admin, c2.message));
  admins.delete(admin.address);
  assert.equal(await auth.session(s.token), null);
  admins.add(admin.address);
  tick(12 * 3600 + 1);
  assert.equal(await auth.session(s.token), null);
  assert.equal(await auth.session("nope"), null);
});
