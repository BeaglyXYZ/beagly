import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  CardSetKind,
  fetchConfig,
  fetchRoom,
  findCardSetPda,
  findConfigPda,
  getAddAdminInstructionAsync,
  getPublishCardSetInstructionAsync,
  getSetRoyaleSettingsInstructionAsync,
} from "@beagly/client";
import {
  type Address,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getTransactionDecoder,
  type KeyPairSigner,
  partiallySignTransaction,
  signBytes,
  type Transaction,
} from "@solana/kit";
import { bootstrap, type Env, startEnv, USDC } from "../../../contract/tests-e2e/harness.ts";
import { adminApi, createAdmin, createAdminAuth } from "../../src/admin/index.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { createCardSet } from "../../src/data/sets.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { PRIVATE_ROOM_ID_MIN } from "../../src/rooms/schedule.ts";
import { seedDataset } from "./api-seed.ts";
import { DB_URL, haveProgram, PROGRAM_SO } from "./relay-env.ts";

const DS = "dataset_it_admin";
const GS = "game_it_admin";

describe("admin API on a surfnet running the Beagly program", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let env: Env;
  let ds: Sql;
  let gs: Sql;
  let admin: KeyPairSigner;
  let second: KeyPairSigner;
  let app: ReturnType<typeof adminApi>;
  let token: string;
  let token2: string;
  let setId: number;

  const call = async <T>(method: string, path: string, body?: unknown, tok?: string) => {
    const res = await app.request(path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "100.80.0.1",
        ...(tok ? { authorization: `Bearer ${tok}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as T & { error?: { code: string } } };
  };

  async function signIn(s: KeyPairSigner) {
    const c = await call<{ message: string }>("POST", "/v1/admin/auth/challenge", {
      wallet: s.address,
    });
    const signature = getBase58Decoder().decode(
      await signBytes(s.keyPair.privateKey, new TextEncoder().encode(c.body.message)),
    );
    const v = await call<{ token: string }>("POST", "/v1/admin/auth/verify", {
      wallet: s.address,
      message: c.body.message,
      signature,
    });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    return v.body.token;
  }

  async function signAndSend(s: KeyPairSigner, wire: string) {
    const tx = getTransactionDecoder().decode(new Uint8Array(Buffer.from(wire, "base64")));
    const signed = await partiallySignTransaction([s.keyPair], tx as Transaction);
    const fresh = getBase64EncodedWireTransaction(
      signed as Parameters<typeof getBase64EncodedWireTransaction>[0],
    );
    const sig = getSignatureFromTransaction(
      signed as Parameters<typeof getSignatureFromTransaction>[0],
    );
    await env.rpc.sendTransaction(fresh, { encoding: "base64" }).send();
    for (let i = 0; i < 40; i++) {
      const st = (await env.rpc.getSignatureStatuses([sig]).send()).value[0];
      if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized")
        return sig;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("not confirmed");
  }

  before(async () => {
    ds = openDb(DB_URL, DS);
    gs = openDb(DB_URL, GS);
    await dropSchema(ds, DS);
    await dropSchema(gs, GS);
    await migrate(ds, DS);
    await migrateGame(gs, GS);
    await seedDataset(ds, 24);
    const set = await createCardSet(
      { sql: ds, log: () => {} },
      { kind: "royale", size: 12, seed: "admin-it", saltKeyHex: "66".repeat(32) },
    );
    setId = set.setId;
    env = await startEnv();
    ({ admin } = await bootstrap(env, 500n * USDC));
    const [cardSet] = await findCardSetPda(setId);
    const sent = await env.send(
      [
        await getPublishCardSetInstructionAsync({
          admin: env.authority,
          cardSet,
          setId,
          kind: CardSetKind.Royale,
          merkleRoot: new Uint8Array(Buffer.from(set.root, "hex")),
          leafCount: set.size,
          depth: set.depth,
          pRugBps: Math.floor((set.nRug * 10_000) / set.size),
          ruleVersion: 1,
          stake: 0n,
        }),
        await getSetRoyaleSettingsInstructionAsync({
          admin,
          params: {
            pickTimeSecs: 15n,
            revealTimeSecs: 15n,
            roundsMax: 3,
            allowedEntries: [USDC, 0n, 0n, 0n],
            maxPlayers: 4,
            feeBps: 200,
            minLeadSecs: 0n,
            maxLeadSecs: 3_600n,
            stuckTimeoutSecs: 300n,
          },
        }),
      ],
      admin,
    );
    await ds`UPDATE card_sets SET published_tx = ${sent.signature} WHERE set_id = ${setId}`;
    second = await env.wallet();
    await env.send(
      [await getAddAdminInstructionAsync({ authority: env.authority, admin: second.address })],
      env.authority,
    );
    const a = createAdmin({
      rpc: env.rpc,
      dataset: ds,
      game: gs,
      keys: { relayer: env.relayer.address, scheduler: second.address },
    });
    app = adminApi(
      a,
      createAdminAuth({ domain: "admin.test", uri: "https://admin.test", isAdmin: a.isAdmin }),
      { perIpPerMinute: 1_000 },
    );
  });

  after(async () => {
    env?.stop();
    await dropSchema(ds, DS);
    await dropSchema(gs, GS);
    await ds.end();
    await gs.end();
  });

  test("only wallets on the onchain admin list can sign in; reads need the session", async () => {
    const stranger = await env.wallet();
    const c = await call("POST", "/v1/admin/auth/challenge", { wallet: stranger.address });
    assert.equal(c.status, 403);
    assert.equal(c.body.error?.code, "not_admin");
    assert.equal((await call("GET", "/v1/admin/overview")).status, 401);
    assert.equal((await call("GET", "/v1/admin/overview", undefined, "ab".repeat(32))).status, 401);
    token = await signIn(admin);
    token2 = await signIn(second);
    const me = await call<{ wallet: string }>("GET", "/v1/admin/me", undefined, token);
    assert.equal(me.body.wallet, admin.address);
  });

  test("overview: vault PnL, config, royale settings, key SOL balances", async () => {
    const o = await call<{
      vault: { balance: string; totalFunded: string; pnl: string };
      config: { admins: string[] };
      keys: { relayer: { sol: number }; faucet: null; scheduler: { address: string } };
    }>("GET", "/v1/admin/overview", undefined, token);
    assert.equal(o.status, 200, JSON.stringify(o.body));
    assert.equal(o.body.vault.balance, (500n * USDC).toString());
    assert.equal(o.body.vault.totalFunded, (500n * USDC).toString());
    assert.equal(o.body.vault.pnl, "0");
    assert.deepEqual(o.body.config.admins.sort(), [admin.address, second.address].sort());
    assert.ok(o.body.keys.relayer.sol > 0);
    assert.equal(o.body.keys.faucet, null);
  });

  test("sets: onchain usage and cards left", async () => {
    const s = await call<{ sets: { setId: number; kind: string; used: number; left: number }[] }>(
      "GET",
      "/v1/admin/sets",
      undefined,
      token,
    );
    assert.deepEqual(
      s.body.sets.map((x) => [x.setId, x.kind, x.used, x.left]),
      [[setId, "royale", 0, 12]],
    );
  });

  test("schedule_room is prepared for the admin to sign, then confirmed, logged and handed to the room worker", async () => {
    const startTs = Number((await env.clock()).unixTimestamp) + 600;
    const p = await call<{
      id: number;
      tx: string;
      params: { room: string };
      simulation: { ok: boolean };
    }>(
      "POST",
      "/v1/admin/actions/schedule_room",
      { params: { entry: USDC.toString(), startTs } },
      token,
    );
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.simulation.ok, true);
    const sig = await signAndSend(admin, p.body.tx);
    const other = await call(
      "POST",
      `/v1/admin/actions/${p.body.id}/confirm`,
      { signature: sig },
      token2,
    );
    assert.equal(other.status, 404);
    const c = await call<{ status: string }>(
      "POST",
      `/v1/admin/actions/${p.body.id}/confirm`,
      { signature: sig },
      token,
    );
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.status, "confirmed");
    const again = await call(
      "POST",
      `/v1/admin/actions/${p.body.id}/confirm`,
      { signature: sig },
      token,
    );
    assert.equal(again.status, 409);
    const room = (await fetchRoom(env.rpc, p.body.params.room as Address)).data;
    assert.equal(room.entry, USDC);
    assert.equal(room.rentPayer, admin.address);
    const [row] =
      await gs`SELECT status, starts_at, creator FROM rooms WHERE room_address = ${p.body.params.room}`;
    assert.equal(row?.status, "open");
    assert.equal(Number(row?.starts_at), startTs);
    assert.equal(row?.creator, admin.address);
    const rooms = await call<{ rooms: { address: string }[] }>(
      "GET",
      "/v1/admin/rooms",
      undefined,
      token,
    );
    assert.ok(rooms.body.rooms.some((r) => r.address === p.body.params.room));
    const log = await call<{ entries: { action: string; status: string; tx: string | null }[] }>(
      "GET",
      "/v1/admin/log",
      undefined,
      token,
    );
    assert.deepEqual(
      log.body.entries.slice(0, 2).map((e) => [e.action, e.status, e.tx]),
      [
        ["schedule_room", "confirmed", sig],
        ["schedule_room", "prepared", null],
      ],
    );
  });

  test("a confirm with some other transaction is refused, and the log cannot be edited", async () => {
    const p = await call<{ id: number; tx: string }>(
      "POST",
      "/v1/admin/actions/set_pause",
      { params: { paused: 4 } },
      token,
    );
    const p2 = await call<{ id: number; tx: string }>(
      "POST",
      "/v1/admin/actions/set_pause",
      { params: { paused: 2 } },
      token,
    );
    const sig2 = await signAndSend(admin, p2.body.tx);
    const wrong = await call(
      "POST",
      `/v1/admin/actions/${p.body.id}/confirm`,
      { signature: sig2 },
      token,
    );
    assert.equal(wrong.status, 422);
    assert.equal(wrong.body.error?.code, "tx_mismatch");
    assert.equal((await fetchConfig(env.rpc, (await findConfigPda())[0])).data.paused, 2);
    await assert.rejects(
      gs`UPDATE admin_log SET status = 'confirmed' WHERE id = ${p.body.id}`,
      /append-only/,
    );
  });

  test("a confirm needs a transaction sent after the prepare, and one signature confirms one action", async () => {
    const prep = async () =>
      (
        await call<{ id: number; tx: string }>(
          "POST",
          "/v1/admin/actions/set_pause",
          { params: { paused: 2 } },
          token,
        )
      ).body;
    const a = await prep();
    const sigA = await signAndSend(admin, a.tx);
    const b = await prep();
    const old = await call("POST", `/v1/admin/actions/${b.id}/confirm`, { signature: sigA }, token);
    assert.equal(old.status, 422, JSON.stringify(old.body));
    assert.equal(old.body.error?.code, "tx_too_old");
    const okA = await call("POST", `/v1/admin/actions/${a.id}/confirm`, { signature: sigA }, token);
    assert.equal(okA.status, 200, JSON.stringify(okA.body));
    const c = await prep();
    const d = await prep();
    const sigC = await signAndSend(admin, c.tx);
    assert.equal(
      (await call("POST", `/v1/admin/actions/${c.id}/confirm`, { signature: sigC }, token)).status,
      200,
    );
    const reused = await call(
      "POST",
      `/v1/admin/actions/${d.id}/confirm`,
      { signature: sigC },
      token,
    );
    assert.equal(reused.status, 409);
    assert.equal(reused.body.error?.code, "signature_used");
    await assert.rejects(
      gs`INSERT INTO admin_log (admin_wallet, action, params, status, tx)
         VALUES (${admin.address}, 'set_pause', ${gs.json({ prepared: String(d.id) })}, 'confirmed', ${sigC})`,
      /unique/,
    );
  });

  test("players paging takes bounded integers only", async () => {
    for (const q of [
      "offset=1e400",
      "offset=-1",
      "offset=1.5",
      "limit=0",
      "limit=201",
      "limit=abc",
    ]) {
      const r = await call("GET", `/v1/admin/players?${q}`, undefined, token);
      assert.equal(r.status, 400, `${q}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error?.code, "bad_query");
    }
    assert.equal(
      (await call("GET", "/v1/admin/players?limit=10&offset=0", undefined, token)).status,
      200,
    );
    assert.equal((await call("GET", "/v1/admin/log?limit=1e400", undefined, token)).status, 400);
  });

  test("logout ends the session", async () => {
    const t = await signIn(second);
    assert.equal((await call("GET", "/v1/admin/me", undefined, t)).status, 200);
    const out = await call("POST", "/v1/admin/auth/logout", undefined, t);
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal((await call("GET", "/v1/admin/me", undefined, t)).status, 401);
    assert.equal((await call("POST", "/v1/admin/auth/logout", undefined, t)).status, 401);
    assert.equal((await call("GET", "/v1/admin/me", undefined, token2)).status, 200);
  });

  test("authority-only actions: an admin is refused, the Config authority prepares, signs and confirms", async () => {
    const before = (await fetchConfig(env.rpc, (await findConfigPda())[0])).data.params;
    const params = {
      houseEdgeBps: before.houseEdgeBps,
      maxLiabilityBps: before.maxLiabilityBps,
      quickDailyLimit: before.quickDailyLimit.toString(),
      quickRevealTimeoutSecs: before.quickRevealTimeoutSecs.toString(),
      quickDealTtlSecs: (before.quickDealTtlSecs + 60n).toString(),
    };
    const byAdmin = await call("POST", "/v1/admin/actions/update_config", { params }, token2);
    assert.equal(byAdmin.status, 403);
    assert.equal(byAdmin.body.error?.code, "authority_only");
    const stake = await call(
      "POST",
      "/v1/admin/actions/set_card_set_stake",
      { params: { setId, stake: "5" } },
      token,
    );
    assert.equal(stake.body.error?.code, "authority_only");
    const authToken = await signIn(env.authority as KeyPairSigner);
    const p = await call<{ id: number; tx: string; simulation: { ok: boolean } }>(
      "POST",
      "/v1/admin/actions/update_config",
      { params },
      authToken,
    );
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.simulation.ok, true, JSON.stringify(p.body));
    const sig = await signAndSend(env.authority as KeyPairSigner, p.body.tx);
    const c = await call<{ status: string }>(
      "POST",
      `/v1/admin/actions/${p.body.id}/confirm`,
      { signature: sig },
      authToken,
    );
    assert.equal(c.body.status, "confirmed");
    const after = (await fetchConfig(env.rpc, (await findConfigPda())[0])).data.params;
    assert.equal(after.quickDealTtlSecs, before.quickDealTtlSecs + 60n);
  });

  test("a scheduled room id is a public id: below 2^63", async () => {
    const startTs = Number((await env.clock()).unixTimestamp) + 900;
    const p = await call<{ params: { roomId: string } }>(
      "POST",
      "/v1/admin/actions/schedule_room",
      { params: { entry: USDC.toString(), startTs } },
      token,
    );
    assert.ok(BigInt(p.body.params.roomId) < PRIVATE_ROOM_ID_MIN);
    assert.ok(BigInt(p.body.params.roomId) > 0n);
  });

  test("bad params and unknown actions are refused before anything is built", async () => {
    const bad = await call(
      "POST",
      "/v1/admin/actions/set_pause",
      { params: { paused: 99 } },
      token,
    );
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error?.code, "bad_params");
    const unknown = await call("POST", "/v1/admin/actions/withdraw_house", { params: {} }, token);
    assert.equal(unknown.status, 404);
  });
});
