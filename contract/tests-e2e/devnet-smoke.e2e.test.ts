// scripts/devnet-smoke.ts against a local surfnet set up like devnet: tUSDC minted by a separate
// faucet key, Config + Royale settings + funded house by scripts/devnet-init.ts, and a Quick and a
// Royale set built by the backend's createCardSet in a throwaway Postgres schema. Time and slots move
// by Surfpool time travel through the script's injectable Waiter. Never touches schema `dataset`.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  fetchCardSet,
  findCardSetPda,
  findPoolTokenPda,
  getWithdrawInstructionAsync,
} from "@beagly/client";
import {
  createKeyPairSignerFromPrivateKeyBytes,
  generateKeyPairSigner,
  getAddressDecoder,
  getAddressEncoder,
  type Signature,
} from "@solana/kit";
import { openDb, type Sql } from "../../backend/src/data/db.ts";
import { dropSchema, migrate } from "../../backend/src/data/migrate.ts";
import { createCardSet } from "../../backend/src/data/sets.ts";
import { createDevnetInit, MAINNET_GENESIS, TUSDC } from "../scripts/devnet-init.ts";
import {
  type Check,
  chainWaiter,
  createSmoke,
  describeEstimates,
  type SmokeKeys,
  type TxRecord,
  type Waiter,
} from "../scripts/devnet-smoke.ts";
import { type Env, startEnv } from "./harness.ts";

const DB_URL = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const SCHEMA = "devnet_smoke_e2e";
const SALT_KEY = "22".repeat(32);
const SCRIPT = fileURLToPath(new URL("../scripts/devnet-smoke.ts", import.meta.url));
const run = promisify(execFile);
const SOL = 1_000_000_000;

const randomAddress = () => getAddressDecoder().decode(randomBytes(32));

async function keypair() {
  const seed = randomBytes(32);
  const signer = await createKeyPairSignerFromPrivateKeyBytes(seed);
  return { signer, bytes: [...seed, ...getAddressEncoder().encode(signer.address)] };
}

interface Summary {
  ok: boolean;
  txs: TxRecord[];
  checks: Check[];
  [k: string]: unknown;
}

describe("devnet-smoke on a surfnet set up like devnet", () => {
  let env: Env;
  let sql: Sql;
  let dir: string;
  let keys: SmokeKeys;
  let files: Record<string, string>;
  let secrets: number[][];
  let quickSet: number;
  let royaleSet: number;
  const logs: string[] = [];
  const waits = { slot: 0, time: 0 };

  /** Time travel instead of real waiting. */
  const waiter: Waiter = {
    async untilSlot(slot) {
      waits.slot++;
      const { slot: now } = await env.clock();
      if (now <= slot + 2n) env.surfnet.timeTravelToSlot(Number(slot) + 3);
    },
    async untilTime(ts) {
      waits.time++;
      const now = (await env.clock()).unixTimestamp;
      if (now < ts) env.surfnet.timeTravelToTimestamp(Number(ts) * 1000);
    },
  };
  const smokeFor = (o: Partial<Parameters<typeof createSmoke>[0]> = {}, k = keys) =>
    createSmoke(
      {
        rpcUrl: env.surfnet.rpcUrl,
        wsUrl: env.surfnet.wsUrl,
        databaseUrl: DB_URL,
        dbSchema: SCHEMA,
        quickSetId: quickSet,
        royaleSetId: royaleSet,
        royalePlayers: 3,
        rpcIntervalMs: 0,
        waiter,
        log: (l) => logs.push(l),
        ...o,
      },
      k,
    );
  const lamports = async (a: string) => (await env.rpc.getBalance(a as never).send()).value;
  const version = async (sig: string) =>
    (
      await env.rpc
        .getTransaction(
          sig as Signature,
          {
            commitment: "confirmed",
            encoding: "json",
            maxSupportedTransactionVersion: 1,
          } as never,
        )
        .send()
    )?.version;

  before(async () => {
    env = await startEnv();
    dir = mkdtempSync(join(tmpdir(), "beagly-devnet-smoke-"));
    const deployer = await keypair();
    const authority = await keypair();
    const relayer = await keypair();
    const faucet = await keypair(); // holds no SOL, like the devnet faucet key
    for (const k of [deployer, authority, relayer]) env.surfnet.fundSol(k.signer.address, 10 * SOL);
    const pd = await env.rpc.getAccountInfo(env.programData, { encoding: "base64" }).send();
    const bytes = Buffer.from(pd.value?.data[0] ?? "", "base64");
    bytes.set(getAddressEncoder().encode(deployer.signer.address), 13);
    env.surfnet.setAccount(
      env.programData,
      Number(pd.value?.lamports),
      new Uint8Array(bytes),
      pd.value?.owner as string,
    );
    keys = { relayer: relayer.signer, authority: authority.signer, faucet: faucet.signer };
    secrets = [authority.bytes, relayer.bytes, faucet.bytes];
    files = {};
    for (const [name, k] of Object.entries({ authority, relayer, faucet })) {
      files[name] = join(dir, `${name}.json`);
      writeFileSync(files[name], JSON.stringify(k.bytes));
    }

    // Card sets built by the pipeline's own createCardSet, in a throwaway schema.
    sql = openDb(DB_URL, SCHEMA);
    await dropSchema(sql, SCHEMA);
    await migrate(sql, SCHEMA);
    const cards = Array.from({ length: 48 }, (_, i) => ({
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
    const ctx = { sql, log: () => {} };
    quickSet = (
      await createCardSet(ctx, { kind: "quick", size: 20, seed: "q", saltKeyHex: SALT_KEY })
    ).setId;
    royaleSet = (
      await createCardSet(ctx, { kind: "royale", size: 8, seed: "r", saltKeyHex: SALT_KEY })
    ).setId;

    // The devnet state, built by the same script that built devnet.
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
      { deployer: deployer.signer, authority: authority.signer, relayer: relayer.signer.address },
    );
    await init.mint();
    await init.init();
    await init.fundHouse(1_000n * TUSDC);
    await init.setMintAuthority(faucet.signer.address);
    await init.publishSet(quickSet);
    await init.publishSet(royaleSet);
  });

  after(async () => {
    await dropSchema(sql, SCHEMA);
    await sql.end();
    env.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("the estimate covers both modes and the funds check passes", async () => {
    const smoke = smokeFor();
    try {
      const q = await smoke.quickEstimate();
      const r = await smoke.royaleEstimate();
      assert.equal(q.transactions, 9);
      assert.equal(q.signatures, 17);
      assert.equal(q.feesLamports, 85_000n);
      assert.equal(q.tusdcMinted, 3n * TUSDC); // three stakes of 1 tUSDC
      assert.ok(q.rentLockedLamports.relayer > 0n);
      assert.equal(r.tusdcMinted, 3n * TUSDC); // 3 players × the smallest entry, 1 tUSDC
      assert.ok(r.rentLockedLamports.authority > 0n); // the room
      const funds = await smoke.checkFunds([q, r]);
      assert.ok(funds.relayerHas >= funds.relayerNeeds);
      assert.match(describeEstimates([q, r]), /total fees 0\.\d+ SOL/);
    } finally {
      await smoke.close();
    }
  });

  test("quick: deal 3, predict + settle 2 (right, wrong), skip 1, withdraw, close everything", async () => {
    const smoke = smokeFor();
    const est = await smoke.quickEstimate();
    const relayerBefore = await lamports(keys.relayer.address);
    const slotWaits = waits.slot;
    const s = (await smoke.quick()) as Summary;
    await smoke.close();
    for (const t of s.txs)
      console.log(`CU ${t.label} (surfnet, v1): ${t.computeUnits}, ${t.sizeBytes} bytes`);
    assert.equal(s.ok, true);
    for (const c of s.checks) assert.ok(c.ok, `${c.name}: expected ${c.expected}, got ${c.actual}`);
    assert.ok(waits.slot > slotWaits, "the draw waited for its seed slot through the Waiter");
    assert.deepEqual(
      s.txs.map((t) => t.label),
      [
        "quick player: faucet mints 3.000000 tUSDC",
        "quick player: deposit + set_session",
        "quick_request_deal(3)",
        "quick_draw",
        "quick_predict + quick_settle card 0 (right)",
        "quick_predict + quick_settle card 1 (wrong)",
        "close_quick_deal",
        "quick player: withdraw 2.940000 + close_player_account",
        "quick player: burn test tUSDC + close token account",
      ],
    );
    for (const t of s.txs) {
      assert.equal(await version(t.signature), 1, `${t.label} is a v1 transaction`);
      assert.equal(t.cuSource, "landed");
      assert.ok((t.computeUnits ?? 0) > 0);
    }
    const settle = s.txs.find((t) => t.label.startsWith("quick_predict"));
    assert.ok(settle && settle.signatures === 2 && settle.sizeBytes <= 1232);
    const cards = s.cards as { right?: boolean; skipped?: boolean; payout?: bigint }[];
    assert.equal(cards[0]?.right, true);
    assert.equal(cards[1]?.right, false);
    assert.equal(cards[2]?.skipped, true);
    // 50:50 set, h = 3%: a right prediction of 1 tUSDC pays 1.94, a wrong one loses the stake.
    assert.equal(cards[0]?.payout, 1_940_000n);
    const b = s.balances as {
      player: { netTusdc: bigint; withdrawn: bigint };
      houseVault: { before: bigint; after: bigint };
      relayerLamports: { spent: bigint };
    };
    // 3 deposited, +0.94 on the right card, -1 on the wrong one.
    assert.equal(b.player.netTusdc, -60_000n);
    assert.equal(b.player.withdrawn, 2_940_000n);
    assert.equal(b.houseVault.after - b.houseVault.before, 60_000n);
    const cs = await fetchCardSet(env.rpc, (await findCardSetPda(quickSet))[0]);
    assert.equal(cs.data.usedCount, 3);
    // Every account the run opened is closed again: the relayer only paid the fees.
    assert.equal(relayerBefore - (await lamports(keys.relayer.address)), est.feesLamports);
    assert.equal(b.relayerLamports.spent, est.feesLamports);
    const p = s.player as Record<string, string>;
    for (const a of [p.playerAccount, p.ownerToken, s.quickDeal as string])
      assert.equal((await env.rpc.getAccountInfo(a as never).send()).value, null);
  });

  test("royale: 3 players, one drops per round, the survivor takes the pot minus the fee", async () => {
    const smoke = smokeFor();
    const est = await smoke.royaleEstimate();
    const relayerBefore = await lamports(keys.relayer.address);
    const authorityBefore = await lamports(keys.authority.address);
    const timeWaits = waits.time;
    const s = (await smoke.royale()) as Summary;
    await smoke.close();
    for (const t of s.txs)
      console.log(`CU ${t.label} (surfnet, v1): ${t.computeUnits}, ${t.sizeBytes} bytes`);
    assert.equal(s.ok, true);
    for (const c of s.checks) assert.ok(c.ok, `${c.name}: expected ${c.expected}, got ${c.actual}`);
    assert.ok(waits.time > timeWaits, "the start waited through the Waiter");
    const rounds = s.rounds as { round: number; picks: { right: boolean }[]; status: string }[];
    assert.equal(rounds.length, 2);
    assert.deepEqual(
      rounds.map((r) => r.picks.map((p) => p.right)),
      [
        [true, true, false],
        [true, false],
      ],
    );
    assert.deepEqual(
      rounds.map((r) => r.status),
      ["AwaitingDraw", "Finished"],
    );
    // game-modes.md §2: N = 3, E = 1, f = 2%: Pot = 2.94, one survivor takes all of it.
    assert.deepEqual(s.pot, {
      players: 3,
      entry: TUSDC,
      feeBps: 200,
      pot: 3n * TUSDC,
      fee: 60_000n,
      share: 2_940_000n,
      toHouse: 60_000n,
    });
    const b = s.balances as {
      players: { netTusdc: bigint }[];
      houseVault: { before: bigint; after: bigint };
      relayerLamports: { spent: bigint };
    };
    assert.deepEqual(
      b.players.map((p) => p.netTusdc),
      [1_940_000n, -TUSDC, -TUSDC],
    );
    assert.equal(b.houseVault.after - b.houseVault.before, 60_000n);
    for (const t of s.txs) assert.equal(await version(t.signature), 1, t.label);
    assert.equal(s.txs.length, est.transactions);
    assert.equal(relayerBefore - (await lamports(keys.relayer.address)), est.feesLamports);
    assert.equal(await lamports(keys.authority.address), authorityBefore);
    assert.equal((await env.rpc.getAccountInfo(s.room as never).send()).value, null);
  });

  test("the real-time waiter (used on devnet) polls the Clock sysvar until the chain moves", async () => {
    const smoke = smokeFor();
    const w = chainWaiter(smoke.rpc, () => {}, 50);
    const { slot, unixTimestamp } = await env.clock();
    // The embedded surfnet only moves when told to: move it while the waiter polls.
    let slotDone = false;
    const s = w.untilSlot(slot).then(() => {
      slotDone = true;
    });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(slotDone, false);
    env.surfnet.timeTravelToSlot(Number(slot) + 5);
    await s;
    let timeDone = false;
    const t = w.untilTime(unixTimestamp + 60n).then(() => {
      timeDone = true;
    });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(timeDone, false);
    env.surfnet.timeTravelToTimestamp(Number(unixTimestamp + 61n) * 1000);
    await t;
    assert.ok((await env.clock()).unixTimestamp >= unixTimestamp + 60n);
    await smoke.close();
  });

  test("a failed simulation stops with the program logs and sends nothing", async () => {
    const smoke = smokeFor();
    const stranger = await generateKeyPairSigner();
    const txs: TxRecord[] = [];
    await assert.rejects(
      (async () =>
        smoke.send(txs, "withdraw from a player that does not exist", [
          await getWithdrawInstructionAsync({
            owner: stranger,
            mint: randomAddress(),
            destination: randomAddress(),
            poolToken: (await findPoolTokenPda())[0],
            amount: 1n,
          }),
        ]))(),
      (e: Error) =>
        /withdraw from a player that does not exist: simulation failed/.test(e.message) &&
        /AccountNotInitialized/.test(e.message) &&
        /Program 96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm invoke/.test(e.message),
    );
    assert.deepEqual(txs, []);
    await smoke.close();
  });

  test("preflight refuses a wrong set kind, too many players and a faucet that cannot mint", async () => {
    const wrongKind = smokeFor({ quickSetId: royaleSet });
    await assert.rejects(wrongKind.quick(), /card set \d+ is Royale, not Quick/);
    const crowd = smokeFor({ royalePlayers: 17 });
    await assert.rejects(crowd.royale(), /players must be 2\.\.16/);
    const notFaucet = smokeFor({}, { ...keys, faucet: await generateKeyPairSigner() });
    await assert.rejects(notFaucet.quick(), /tUSDC mint authority is .* not the faucet key/);
    const missing = smokeFor({ quickSetId: 99_999 });
    await assert.rejects(missing.quickEstimate());
  });

  test("the CLI dry run prints the estimate and the JSON summary, sends nothing, leaks no key", async () => {
    const before = await lamports(keys.relayer.address);
    const { stdout, stderr } = await run(process.execPath, [SCRIPT, "all", "--dry-run"], {
      env: {
        ...process.env,
        BEAGLY_RPC: env.surfnet.rpcUrl,
        BEAGLY_WS: env.surfnet.wsUrl,
        BEAGLY_RELAYER: files.relayer,
        BEAGLY_AUTHORITY: files.authority,
        BEAGLY_FAUCET: files.faucet,
        DATABASE_URL: DB_URL,
        BEAGLY_DB_SCHEMA: SCHEMA,
        BEAGLY_QUICK_SET: String(quickSet),
        BEAGLY_ROYALE_SET: String(royaleSet),
        BEAGLY_RPC_INTERVAL_MS: "0",
      },
    });
    assert.match(stderr, /cost estimate \(devnet\):/);
    assert.match(stderr, /dry run: nothing sent/);
    const out = JSON.parse(stdout);
    assert.equal(out.dryRun, true);
    assert.deepEqual(
      out.estimate.map((e: { mode: string }) => e.mode),
      ["quick", "royale"],
    );
    assert.equal(out.keys.faucet, keys.faucet.address);
    assert.equal(await lamports(keys.relayer.address), before);
    for (const secret of secrets) {
      const s = JSON.stringify(secret.slice(0, 32)).slice(1, -1);
      assert.ok(!stdout.includes(s) && !stderr.includes(s));
    }
    await assert.rejects(
      run(process.execPath, [SCRIPT, "bogus"], { env: { ...process.env, DATABASE_URL: DB_URL } }),
      /usage/,
    );
  });
});

describe("devnet-smoke refuses mainnet", () => {
  test("nothing is read or sent when the RPC's genesis hash is mainnet's", async () => {
    const server = createServer((req, res) => {
      req.resume();
      req.on("end", () =>
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ jsonrpc: "2.0", id: 0, result: MAINNET_GENESIS })),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    try {
      const signer = await generateKeyPairSigner();
      const smoke = createSmoke(
        {
          rpcUrl: `http://127.0.0.1:${port}`,
          databaseUrl: DB_URL,
          rpcIntervalMs: 0,
          log: () => {},
        },
        { relayer: signer, authority: signer, faucet: signer },
      );
      await assert.rejects(smoke.quick(), /refusing to run: this RPC is Solana mainnet/);
      await assert.rejects(smoke.royale(), /mainnet/);
      await assert.rejects(smoke.send([], "x", []), /mainnet/);
    } finally {
      server.close();
    }
  });
});
