import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { ApiError, FaucetResponse, FaucetStatusResponse } from "@beagly/shared";
import { generateKeyPairSigner } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { bootstrap, type Env, startEnv, USDC } from "../../../contract/tests-e2e/harness.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema } from "../../src/data/migrate.ts";
import { createFaucet, faucetApi } from "../../src/faucet/index.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { DB_URL, haveProgram, PROGRAM_SO } from "./relay-env.ts";

const GS = "game_it_faucet";
const AMOUNT = 100n * USDC;

describe("tUSDC faucet on a surfnet", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let env: Env;
  let gs: Sql;
  let genesis: string;
  let t = 1_800_000_000;
  const now = () => t;

  const make = async (
    o: {
      genesis?: string;
      ipMax?: number;
      faucet?: Env["authority"];
      maxPerDay?: number;
      minLamports?: bigint;
      confirmTimeoutMs?: number;
    } = {},
  ) =>
    faucetApi(
      createFaucet({
        rpc: env.rpc,
        faucet: o.faucet ?? env.authority,
        game: gs,
        amount: AMOUNT,
        cooldownSecs: 24 * 3600,
        ipMaxPerDay: o.ipMax ?? 3,
        maxPerDay: o.maxPerDay ?? 1_000,
        minLamports: o.minLamports ?? 0n,
        ...(o.confirmTimeoutMs !== undefined ? { confirmTimeoutMs: o.confirmTimeoutMs } : {}),
        devnetGenesis: o.genesis ?? genesis,
        now,
        log: () => {},
      }),
    );

  const claim = async (
    app: Awaited<ReturnType<typeof make>>,
    wallet: string,
    ip = "198.51.100.7",
  ) => {
    const r = await app.request("/v1/faucet", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.1, ${ip}` },
      body: JSON.stringify({ wallet }),
    });
    return { status: r.status, body: (await r.json()) as FaucetResponse & ApiError };
  };
  const balance = async (wallet: string) => {
    const [ata] = await findAssociatedTokenPda({
      owner: wallet as never,
      mint: env.mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const acc = await env.rpc.getAccountInfo(ata).send();
    return acc.value ? await env.tokenBalance(ata) : null;
  };

  before(async () => {
    env = await startEnv();
    await bootstrap(env);
    genesis = await env.rpc.getGenesisHash().send();
    gs = openDb(DB_URL, GS);
    await dropSchema(gs, GS);
    await migrateGame(gs, GS);
  });
  after(async () => {
    env?.stop();
    await dropSchema(gs, GS);
    await gs?.end();
  });

  test("a fresh wallet gets its token account and 100 tUSDC, then waits 24 h", async () => {
    const app = await make();
    const w = (await generateKeyPairSigner()).address;
    assert.equal(await balance(w), null);
    const first = await claim(app, w);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.amount, AMOUNT.toString());
    assert.equal(first.body.nextClaimAt, t + 24 * 3600);
    assert.equal(await balance(w), AMOUNT);
    const again = await claim(app, w);
    assert.equal(again.status, 429);
    assert.equal(again.body.error.code, "cooldown");
    const status = (await (
      await app.request(`/v1/faucet/status?wallet=${w}`)
    ).json()) as FaucetStatusResponse;
    assert.equal(status.nextClaimAt, t + 24 * 3600);
    t += 24 * 3600;
    assert.equal(
      ((await (await app.request(`/v1/faucet/status?wallet=${w}`)).json()) as FaucetStatusResponse)
        .nextClaimAt,
      null,
    );
    assert.equal((await claim(app, w)).status, 200);
    assert.equal(await balance(w), 2n * AMOUNT);
  });

  test("a double click mints once and both clicks get the same signature", async () => {
    const app = await make();
    const w = (await generateKeyPairSigner()).address;
    const [a, b] = await Promise.all([claim(app, w, "203.0.113.9"), claim(app, w, "203.0.113.9")]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(a.body.signature, b.body.signature);
    assert.equal(await balance(w), AMOUNT);
    const [row] = await gs`SELECT count(*)::int AS n FROM faucet_claims WHERE wallet = ${w}`;
    assert.equal(row?.n, 1);
  });

  test("one IP gets at most ipMaxPerDay claims, read from the proxy's last hop", async () => {
    const app = await make({ ipMax: 2 });
    const ip = "192.0.2.44";
    for (let i = 0; i < 2; i++)
      assert.equal((await claim(app, (await generateKeyPairSigner()).address, ip)).status, 200);
    const third = await claim(app, (await generateKeyPairSigner()).address, ip);
    assert.equal(third.status, 429);
    assert.equal(third.body.error.code, "ip_limit");
  });

  test("bad wallets are refused", async () => {
    const app = await make();
    assert.equal((await claim(app, "not-a-wallet")).body.error.code, "bad_wallet");
    const r = await app.request("/v1/faucet/status?wallet=xyz");
    assert.equal(r.status, 400);
  });

  test("refuses any cluster that is not devnet", async () => {
    const app = await make({ genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBX" });
    const r = await claim(app, (await generateKeyPairSigner()).address, "192.0.2.90");
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, "not_devnet");
  });

  test("a faucet key without SOL gets a clear error and nothing is recorded", async () => {
    const broke = await generateKeyPairSigner();
    const app = await make({ faucet: broke as never });
    const w = (await generateKeyPairSigner()).address;
    const r = await claim(app, w, "192.0.2.91");
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, "faucet_low_sol");
    assert.match(r.body.error.message, /faucet\.solana\.com/);
    const [row] = await gs`SELECT count(*)::int AS n FROM faucet_claims WHERE wallet = ${w}`;
    assert.equal(row?.n, 0);
  });

  test("many random wallets fired at once from one IP get exactly ipMaxPerDay claims", async () => {
    const app = await make({ ipMax: 3 });
    const ip = "192.0.2.150";
    const wallets = await Promise.all(
      Array.from({ length: 12 }, async () => (await generateKeyPairSigner()).address),
    );
    const res = await Promise.all(wallets.map((w) => claim(app, w, ip)));
    assert.equal(res.filter((r) => r.status === 200).length, 3);
    assert.equal(res.filter((r) => r.body.error?.code === "ip_limit").length, 9);
    const [row] = await gs`SELECT count(*)::int AS n FROM faucet_claims WHERE ip = ${ip}`;
    assert.equal(row?.n, 3);
  });

  test("a global daily cap holds across many IPs fired at once", async () => {
    const [before] = await gs`
      SELECT count(*)::int AS n FROM faucet_claims WHERE status <> 'failed' AND created_at > ${t - 86_400}`;
    const app = await make({ maxPerDay: Number(before?.n) + 2 });
    const res = await Promise.all(
      Array.from({ length: 6 }, async (_, i) =>
        claim(app, (await generateKeyPairSigner()).address, `198.18.0.${i}`),
      ),
    );
    assert.equal(res.filter((r) => r.status === 200).length, 2);
    assert.equal(res.filter((r) => r.body.error?.code === "daily_cap").length, 4);
  });

  test("the faucet keeps a SOL reserve", async () => {
    const app = await make({ minLamports: 10_000_000_000_000n });
    const r = await claim(app, (await generateKeyPairSigner()).address, "192.0.2.160");
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, "faucet_low_sol");
  });

  test("the faucet itself, the mint, token programs and off-curve addresses are refused", async () => {
    const app = await make();
    for (const w of [
      env.authority.address,
      env.mint,
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
      "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
      "11111111111111111111111111111111",
      env.houseToken,
    ]) {
      const r = await claim(app, w, "192.0.2.170");
      assert.equal(r.status, 400, w);
      assert.equal(r.body.error.code, "bad_wallet", w);
    }
  });

  test("a claim whose confirmation is still unknown keeps counting toward the limits", async () => {
    const app = await make({ confirmTimeoutMs: 0 });
    const w = (await generateKeyPairSigner()).address;
    const first = await claim(app, w, "192.0.2.180");
    assert.equal(first.status, 502);
    const [row] = await gs`SELECT status FROM faucet_claims WHERE wallet = ${w}`;
    assert.equal(row?.status, "unknown");
    const again = await claim(await make(), w, "192.0.2.181");
    assert.equal(again.status, 429);
    assert.equal(again.body.error.code, "cooldown");
  });
});
