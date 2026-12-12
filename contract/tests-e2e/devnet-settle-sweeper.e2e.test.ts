// scripts/devnet-settle-sweeper.ts against a local surfnet set up like devnet (devnet-init builds
// tUSDC, Config, the house and a Quick set made by the backend's createCardSet in a throwaway
// Postgres schema). A player plays Quick from their own wallet, with no relayer and no settle; the
// sweeper must settle every prediction before `quick_claim_timeout` could pay it as right.
// Never touches schema `dataset`.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  BEAGLY_ERROR__ALREADY_SETTLED,
  createSessionKey,
  fetchCardSet,
  fetchConfig,
  fetchPlayerAccount,
  fetchQuickDeal,
  findCardSetPda,
  findPlayerAccountPda,
  findQuickDealPda,
  getDepositWithSessionInstructions,
  getQuickClaimTimeoutInstructionAsync,
  getQuickDrawInstruction,
  getQuickPredictInstructionAsync,
  getQuickRequestDealInstructionAsync,
  quickPayout,
  sessionExpiry,
} from "@beagly/client";
import {
  type Address,
  createKeyPairSignerFromPrivateKeyBytes,
  getAddressDecoder,
  getAddressEncoder,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { openDb, type Sql } from "../../backend/src/data/db.ts";
import { dropSchema, migrate } from "../../backend/src/data/migrate.ts";
import { createCardSet } from "../../backend/src/data/sets.ts";
import { createDevnetInit, TUSDC } from "../scripts/devnet-init.ts";
import { createSweeper, isAlreadySettled } from "../scripts/devnet-settle-sweeper.ts";
import { type Env, expectProgramError, startEnv } from "./harness.ts";

const DB_URL = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const SCHEMA = "settle_sweeper_e2e";
const SALT_KEY = "33".repeat(32);
const SCRIPT = fileURLToPath(new URL("../scripts/devnet-settle-sweeper.ts", import.meta.url));
const run = promisify(execFile);
const SOL = 1_000_000_000;

const randomAddress = () => getAddressDecoder().decode(randomBytes(32));

async function keypair() {
  const seed = randomBytes(32);
  const signer = await createKeyPairSignerFromPrivateKeyBytes(seed);
  return { signer, bytes: [...seed, ...getAddressEncoder().encode(signer.address)] };
}

describe("settle sweeper closes the Quick claim-timeout bypass", () => {
  let env: Env;
  let sql: Sql;
  let dir: string;
  let setId: number;
  let cardSet: Address;
  let mint: Address;
  let authority: KeyPairSigner;
  let sweeperKey: Awaited<ReturnType<typeof keypair>>;
  let sweeperFile: string;
  let houseToken: Address;
  let poolToken: Address;
  const events: string[] = [];

  const sweeperFor = (payer: KeyPairSigner = sweeperKey.signer) =>
    createSweeper(
      {
        rpcUrl: env.surfnet.rpcUrl,
        databaseUrl: DB_URL,
        dbSchema: SCHEMA,
        rpcIntervalMs: 0,
        emit: (l) => events.push(l),
      },
      payer,
    );

  /** A player with its own SOL: deposits, requests, draws and predicts with no relayer at all. */
  async function selfPlayer(deposit: bigint) {
    const owner = await env.wallet(2);
    const [ownerToken] = await findAssociatedTokenPda({
      owner: owner.address,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    await env.send(
      [
        await getCreateAssociatedTokenIdempotentInstructionAsync({
          payer: owner,
          owner: owner.address,
          mint,
        }),
        getMintToInstruction({
          mint,
          token: ownerToken,
          mintAuthority: authority,
          amount: deposit,
        }),
      ],
      owner,
    );
    const { signer: session } = await createSessionKey();
    const now = (await env.clock()).unixTimestamp;
    await env.send(
      await getDepositWithSessionInstructions({
        owner,
        payer: owner,
        mint,
        ownerToken,
        amount: deposit,
        sessionKey: session.address,
        expiry: sessionExpiry(now, 1),
        limit: deposit,
      }),
      owner,
    );
    const [account] = await findPlayerAccountPda({ owner: owner.address });
    return { owner, account };
  }

  async function selfDeal(p: Awaited<ReturnType<typeof selfPlayer>>, count: number) {
    const seq = (await fetchPlayerAccount(env.rpc, p.account)).data.dealSeq;
    const [quickDeal] = await findQuickDealPda(p.account, seq);
    await env.send(
      [
        await getQuickRequestDealInstructionAsync({
          signer: p.owner,
          payer: p.owner,
          playerAccount: p.account,
          cardSet,
          quickDeal,
          count,
        }),
      ],
      p.owner,
    );
    await env.advanceSlots(3);
    await env.send([getQuickDrawInstruction({ quickDeal, cardSet })], p.owner);
    return quickDeal;
  }

  async function predict(
    p: Awaited<ReturnType<typeof selfPlayer>>,
    quickDeal: Address,
    k: number,
    side: number,
  ) {
    await env.send(
      [
        await getQuickPredictInstructionAsync({
          signer: p.owner,
          houseToken,
          playerAccount: p.account,
          quickDeal,
          cardSet,
          cardIndex: k,
          side,
        }),
      ],
      p.owner,
    );
  }

  /** The committed outcome of a dealt card, read from the throwaway schema (test-side only). */
  async function outcomeOf(quickDeal: Address, k: number) {
    const d = (await fetchQuickDeal(env.rpc, quickDeal)).data;
    const [row] =
      await sql`SELECT outcome FROM card_set_leaves WHERE set_id = ${setId} AND leaf_index = ${d.cards[k] as number}`;
    return { leaf: d.cards[k] as number, outcome: Number(row?.outcome) };
  }

  const claimTimeout = async (
    p: Awaited<ReturnType<typeof selfPlayer>>,
    quickDeal: Address,
    k: number,
  ) =>
    env.send(
      [
        await getQuickClaimTimeoutInstructionAsync({
          playerAccount: p.account,
          quickDeal,
          cardSet,
          mint,
          poolToken,
          houseToken,
          cardIndex: k,
        }),
      ],
      p.owner,
    );

  before(async () => {
    env = await startEnv();
    dir = mkdtempSync(join(tmpdir(), "beagly-settle-sweeper-"));
    const deployer = await keypair();
    const auth = await keypair();
    const relayer = await keypair();
    sweeperKey = await keypair();
    for (const k of [deployer, auth, relayer, sweeperKey])
      env.surfnet.fundSol(k.signer.address, 10 * SOL);
    authority = auth.signer;
    sweeperFile = join(dir, "sweeper.json");
    writeFileSync(sweeperFile, JSON.stringify(sweeperKey.bytes));
    const pd = await env.rpc.getAccountInfo(env.programData, { encoding: "base64" }).send();
    const bytes = Buffer.from(pd.value?.data[0] ?? "", "base64");
    bytes.set(getAddressEncoder().encode(deployer.signer.address), 13);
    env.surfnet.setAccount(
      env.programData,
      Number(pd.value?.lamports),
      new Uint8Array(bytes),
      pd.value?.owner as string,
    );

    sql = openDb(DB_URL, SCHEMA);
    await dropSchema(sql, SCHEMA);
    await migrate(sql, SCHEMA);
    const cards = Array.from({ length: 32 }, (_, i) => ({
      pool_address: randomAddress(),
      base_token: randomAddress(),
      venue: i % 2 ? "pumpswap" : "raydium",
      t0: 1_760_000_000 + i * 3600,
      launch_week: "2026-11-02",
      qualifies: true,
      volume_24h_usd: 50_000,
      active_hours: 20,
      has_trades: true,
      has_liquidity: true,
      features: sql.json({}),
      snapshot_json: "{}",
      snapshot_sha256: randomBytes(32).toString("hex"),
      sources: sql.json([]),
      computed_at: new Date(),
    }));
    await sql`INSERT INTO cards ${sql(cards as never)}`;
    const outcomes = cards.map((c, i) => ({
      pool_address: c.pool_address,
      rule_version: "R6v1",
      rule_code: 2,
      horizon_days: 7,
      label: i % 2 ? "RUG" : "RUN",
      p0: 1,
      p_end: i % 2 ? 0.01 : 1,
      ratio: i % 2 ? 0.01 : 1,
      daily_volumes: sql.json([]),
      price_hit: i % 2 === 1,
      volume_hit: false,
      horizon_ts: c.t0 + 7 * 86_400,
      source_endpoint: "fixture",
      source_fetched_at: new Date(),
      computed_at: new Date(),
    }));
    await sql`INSERT INTO outcomes ${sql(outcomes as never)}`;
    setId = (
      await createCardSet(
        { sql, log: () => {} },
        { kind: "quick", size: 20, seed: "s", saltKeyHex: SALT_KEY },
      )
    ).setId;

    const init = createDevnetInit(
      {
        rpcUrl: env.surfnet.rpcUrl,
        wsUrl: env.surfnet.wsUrl,
        statePath: join(dir, "state.json"),
        databaseUrl: DB_URL,
        dbSchema: SCHEMA,
        rpcIntervalMs: 0,
        log: () => {},
      },
      { deployer: deployer.signer, authority: authority, relayer: relayer.signer.address },
    );
    await init.mint();
    await init.init();
    await init.fundHouse(1_000n * TUSDC);
    await init.publishSet(setId);
    [cardSet] = await findCardSetPda(setId);
    const cfg = (await fetchConfig(env.rpc, env.config)).data;
    mint = cfg.mint;
    houseToken = cfg.houseToken;
    poolToken = cfg.poolToken;
    assert.equal(cfg.params.quickRevealTimeoutSecs, 300n);
  });

  after(async () => {
    await dropSchema(sql, SCHEMA);
    await sql.end();
    env.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  let player: Awaited<ReturnType<typeof selfPlayer>>;
  let deal: Address;

  test("self-played predictions (no relayer) are settled by one pass: right pays, wrong loses; timeout pays nothing", async () => {
    const stake = 1n * TUSDC;
    player = await selfPlayer(5n * stake);
    deal = await selfDeal(player, 3);
    const c0 = await outcomeOf(deal, 0);
    const c1 = await outcomeOf(deal, 1);
    await predict(player, deal, 0, c0.outcome); // right
    await predict(player, deal, 1, c1.outcome ^ 1); // wrong
    const before = (await fetchPlayerAccount(env.rpc, player.account)).data.balance;
    assert.equal(before, 3n * stake); // both stakes debited
    const houseBefore = await env.tokenBalance(houseToken);

    const sweeper = sweeperFor();
    const r = await sweeper.pass();
    await sweeper.close();
    assert.deepEqual(r.errors, []);
    assert.equal(r.pending, 2, "card 2 was never predicted and is not touched");
    assert.equal(r.settled.length, 2);
    const s0 = r.settled.find((s) => s.cardIndex === 0);
    const s1 = r.settled.find((s) => s.cardIndex === 1);
    assert.equal(s0?.right, true);
    assert.equal(s1?.right, false);
    assert.equal(s0?.leaf, c0.leaf);
    for (const s of r.settled) {
      const tx = await env.rpc
        .getTransaction(
          s.signature as Signature,
          { commitment: "confirmed", encoding: "json", maxSupportedTransactionVersion: 1 } as never,
        )
        .send();
      assert.equal((tx as { version?: unknown } | null)?.version, 1, "sweeper sends v1");
    }
    const cs = (await fetchCardSet(env.rpc, cardSet)).data;
    const cfg = (await fetchConfig(env.rpc, env.config)).data;
    const payout = quickPayout(stake, c0.outcome, cs.pRugBps, cfg.params.houseEdgeBps);
    const d = (await fetchQuickDeal(env.rpc, deal)).data;
    assert.equal(d.settledMask, 0b011);
    assert.equal(d.predictedMask, 0b011);
    const afterSettle = (await fetchPlayerAccount(env.rpc, player.account)).data.balance;
    assert.equal(afterSettle, before + payout, "right card credited, wrong card lost its stake");
    assert.equal(await env.tokenBalance(houseToken), houseBefore - (payout - stake) + stake);
    const lines = events.map((l) => JSON.parse(l));
    assert.equal(lines.filter((l) => l.type === "settle").length, 2);
    assert.equal(lines.at(-1).type, "heartbeat");
    assert.equal(lines.at(-1).settled, 2);

    // Past the reveal timeout, quick_claim_timeout has nothing left to pay on either card.
    await env.advanceTime(301);
    await expectProgramError(claimTimeout(player, deal, 0), BEAGLY_ERROR__ALREADY_SETTLED);
    await expectProgramError(claimTimeout(player, deal, 1), BEAGLY_ERROR__ALREADY_SETTLED);
    assert.equal((await fetchPlayerAccount(env.rpc, player.account)).data.balance, afterSettle);

    // A second pass finds nothing to do.
    const again = sweeperFor();
    const r2 = await again.pass();
    await again.close();
    assert.equal(r2.pending, 0);
    assert.equal(r2.settled.length, 0);
  });

  test("two sweepers racing on one card: one settles, the other skips or finds nothing", async () => {
    const c2 = await outcomeOf(deal, 2);
    await predict(player, deal, 2, c2.outcome ^ 1);
    const a = sweeperFor();
    // A different fee payer (like the backend relayer) so the two settles are distinct transactions.
    const b = sweeperFor(await env.wallet(1));
    const [ra, rb] = await Promise.all([a.pass(), b.pass()]);
    await a.close();
    await b.close();
    console.log(
      `race: pending ${ra.pending}/${rb.pending}, settled ${ra.settled.length}/${rb.settled.length}, skipped ${ra.skipped.length}/${rb.skipped.length}`,
    );
    assert.deepEqual([...ra.errors, ...rb.errors], []);
    assert.equal(ra.settled.length + rb.settled.length, 1);
    assert.equal(ra.skipped.length + rb.skipped.length, ra.pending + rb.pending - 1);
    assert.equal((await fetchQuickDeal(env.rpc, deal)).data.settledMask, 0b111);
    // The skip path recognises AlreadySettled in every shape it can arrive in.
    assert.ok(
      isAlreadySettled({ InstructionError: [0, { Custom: BEAGLY_ERROR__ALREADY_SETTLED }] }),
    );
    assert.ok(
      isAlreadySettled(new Error("Program log: AnchorError ... Error Code: AlreadySettled.")),
    );
    assert.ok(!isAlreadySettled({ InstructionError: [0, { Custom: 6031 }] }));
  });

  test("a proof that does not reach the onchain root is never sent", async () => {
    const p = await selfPlayer(2n * TUSDC);
    const d = await selfDeal(p, 1);
    const c = await outcomeOf(d, 0);
    await predict(p, d, 0, c.outcome);
    const [row] =
      await sql`SELECT proof FROM card_set_leaves WHERE set_id = ${setId} AND leaf_index = ${c.leaf}`;
    const proof = row?.proof as string[];
    const forged = [...proof];
    forged[0] = "ab".repeat(32);
    await sql`UPDATE card_set_leaves SET proof = ${forged} WHERE set_id = ${setId} AND leaf_index = ${c.leaf}`;
    const s = sweeperFor();
    try {
      const r = await s.pass();
      assert.equal(r.settled.length, 0);
      assert.equal(r.errors.length, 1);
      assert.match(r.errors[0]?.error ?? "", /proof does not reach the onchain root/);
      assert.equal((await fetchQuickDeal(env.rpc, d)).data.settledMask, 0);
    } finally {
      await s.close();
      await sql`UPDATE card_set_leaves SET proof = ${proof} WHERE set_id = ${setId} AND leaf_index = ${c.leaf}`;
    }
    // With the real proof back, the CLI (keys by path, --once) settles it and prints no key.
    const out = await run("node", [SCRIPT, "--once"], {
      env: {
        ...process.env,
        BEAGLY_RPC: env.surfnet.rpcUrl,
        BEAGLY_SWEEPER: sweeperFile,
        DATABASE_URL: DB_URL,
        BEAGLY_DB_SCHEMA: SCHEMA,
        BEAGLY_RPC_INTERVAL_MS: "0",
      },
    });
    const lines = out.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(lines[0].type, "start");
    assert.equal(lines[0].payer, sweeperKey.signer.address);
    const settle = lines.find((l) => l.type === "settle");
    assert.equal(settle?.deal, d);
    assert.equal(settle?.right, true);
    assert.equal(lines.at(-1).type, "heartbeat");
    assert.equal((await fetchQuickDeal(env.rpc, d)).data.settledMask, 1);
    const secret = Buffer.from(sweeperKey.bytes.slice(0, 32)).toString("hex");
    assert.ok(!out.stdout.includes(secret) && !out.stderr.includes(secret));
    assert.ok(!out.stdout.includes(JSON.stringify(sweeperKey.bytes)));
  });
  test("load: 3 players x 5 cards predicted without a relayer, all settled in one pass", async () => {
    const left = await (async () => {
      const cs = (await fetchCardSet(env.rpc, cardSet)).data;
      return cs.leafCount - cs.usedCount;
    })();
    assert.ok(left >= 15, `${left} cards left`);
    let expectRight = 0;
    for (let n = 0; n < 3; n++) {
      const p = await selfPlayer(5n * TUSDC);
      const d = await selfDeal(p, 5);
      for (let k = 0; k < 5; k++) {
        const { outcome } = await outcomeOf(d, k);
        const right = (n + k) % 2 === 0;
        if (right) expectRight++;
        await predict(p, d, k, right ? outcome : outcome ^ 1);
      }
    }
    const s = sweeperFor();
    const dry = await s.pass({ dryRun: true });
    assert.equal(dry.wouldSettle.length, 15);
    assert.equal(dry.settled.length, 0);
    const t0 = performance.now();
    const r = await s.pass();
    const ms = performance.now() - t0;
    await s.close();
    console.log(
      `load: ${r.settled.length} settles from ${r.deals} deals in ${ms.toFixed(0)} ms (surfnet)`,
    );
    assert.deepEqual(r.errors, []);
    assert.equal(r.pending, 15);
    assert.equal(r.settled.length, 15);
    assert.equal(r.settled.filter((x) => x.right).length, expectRight);
    assert.equal(new Set(r.settled.map((x) => x.signature)).size, 15);
  });
});
