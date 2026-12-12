// scripts/devnet-init.ts against a local surfnet: every subcommand, its re-run (a no-op), the
// refusals, and publish-set reading a set the data pipeline built (backend createCardSet) in a
// throwaway Postgres schema. Never touches schema `dataset`.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  BEAGLY_ERROR__UNAUTHORIZED,
  CardSetKind,
  fetchCardSet,
  fetchConfig,
  fetchHouseVault,
  fetchMaybeConfig,
  fetchRoyaleSettings,
  findCardSetPda,
  findConfigPda,
  findHousePda,
  findRoyaleSettingsPda,
  getInitConfigInstructionAsync,
  getPublishCardSetInstructionAsync,
  getRevealCardInstructionAsync,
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
  fetchMint,
  fetchToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { openDb, type Sql } from "../../backend/src/data/db.ts";
import { dropSchema, migrate } from "../../backend/src/data/migrate.ts";
import { createCardSet } from "../../backend/src/data/sets.ts";
import {
  createDevnetInit,
  DEFAULT_QUICK_STAKE,
  parseTusdc,
  pRugBps,
  QUICK_PARAMS,
  ROYALE_PARAMS,
  TUSDC,
} from "../scripts/devnet-init.ts";
import { type Env, expectProgramError, startEnv } from "./harness.ts";

const DB_URL = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
const SCHEMA = "devnet_init_e2e";
const SALT_KEY = "11".repeat(32);
const SCRIPT = fileURLToPath(new URL("../scripts/devnet-init.ts", import.meta.url));
const run = promisify(execFile);

const randomAddress = () => getAddressDecoder().decode(randomBytes(32));

/** A signer whose secret we hold, so it can also be written as a Solana keypair file for the CLI. */
async function keypair() {
  const seed = randomBytes(32);
  const signer = await createKeyPairSignerFromPrivateKeyBytes(seed);
  const bytes = [...seed, ...getAddressEncoder().encode(signer.address)];
  return { signer, bytes };
}

describe("devnet-init on a surfnet", () => {
  let env: Env;
  let sql: Sql;
  let dir: string;
  let statePath: string;
  let deployer: Awaited<ReturnType<typeof keypair>>;
  let authority: Awaited<ReturnType<typeof keypair>>;
  let relayer: Awaited<ReturnType<typeof keypair>>;
  let ops: ReturnType<typeof createDevnetInit>;
  let quickSet: number;
  let practiceSet: number;
  let tamperedSet: number;
  let squattedSet: number;
  let oldRuleSet: number;
  const logs: string[] = [];

  const opsFor = (d: KeyPairSigner) =>
    createDevnetInit(
      {
        rpcUrl: env.surfnet.rpcUrl,
        wsUrl: env.surfnet.wsUrl,
        statePath,
        databaseUrl: DB_URL,
        dbSchema: SCHEMA,
        rpcIntervalMs: 0,
        log: (l) => logs.push(l),
      },
      { deployer: d, authority: authority.signer, relayer: relayer.signer.address },
    );
  const state = () =>
    Object.values(JSON.parse(readFileSync(statePath, "utf8")))[0] as {
      mint: string;
      mintAuthority?: string;
      txs: Record<string, string>;
      sets: Record<string, { tx: string | null; root: string; stake: string }>;
    };
  const houseBalance = async () => (await ops.status()).house?.balance;

  before(async () => {
    env = await startEnv();
    dir = mkdtempSync(join(tmpdir(), "beagly-devnet-init-"));
    statePath = join(dir, "state.json");
    deployer = await keypair();
    authority = await keypair();
    relayer = await keypair();
    for (const k of [deployer, authority, relayer])
      env.surfnet.fundSol(k.signer.address, 10 * 1_000_000_000);
    // The harness made env.authority the upgrade authority; hand it to our deployer instead.
    const pd = await env.rpc.getAccountInfo(env.programData, { encoding: "base64" }).send();
    const bytes = Buffer.from(pd.value?.data[0] ?? "", "base64");
    bytes.set(getAddressEncoder().encode(deployer.signer.address), 13);
    env.surfnet.setAccount(
      env.programData,
      Number(pd.value?.lamports),
      new Uint8Array(bytes),
      pd.value?.owner as string,
    );
    ops = opsFor(deployer.signer);

    // A throwaway schema with the backend migrations, synthetic labelled cards (R6v1), and sets
    // built by the pipeline's own createCardSet.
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
    const mk = async (kind: "quick" | "practice", size: number, seed: string) =>
      (await createCardSet(ctx, { kind, size, seed, saltKeyHex: SALT_KEY })).setId;
    quickSet = await mk("quick", 20, "q");
    practiceSet = await mk("practice", 8, "p");
    tamperedSet = await mk("quick", 8, "t");
    squattedSet = await mk("practice", 4, "s");
    // An R7v1 (30-day) set, the rule card sets no longer use.
    await sql`
      INSERT INTO outcomes
      SELECT pool_address, 'R7v1', 1, 30, label, p0, p_end, ratio, daily_volumes, price_hit,
        volume_hit, horizon_ts, source_endpoint, source_fetched_at, computed_at
      FROM outcomes WHERE rule_version = 'R6v1'`;
    oldRuleSet = (
      await createCardSet(ctx, {
        kind: "practice",
        size: 4,
        seed: "r7",
        ruleVersion: "R7v1",
        saltKeyHex: SALT_KEY,
      })
    ).setId;
    await sql`UPDATE card_sets SET merkle_root = ${"ab".repeat(32)} WHERE set_id = ${tamperedSet}`;
  });

  after(async () => {
    await dropSchema(sql, SCHEMA);
    await sql.end();
    env.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("status on a fresh cluster shows nothing initialized", async () => {
    const s = await ops.status();
    assert.equal(s.upgradeAuthority, deployer.signer.address);
    assert.equal(s.config, null);
    assert.equal(s.mint, null);
    assert.equal(s.royaleSettings, null);
    assert.equal(s.house, null);
    assert.deepEqual(s.cardSets, []);
  });

  test("init before mint is refused", async () => {
    await assert.rejects(ops.init(), /run `mint` first/);
  });

  test("mint creates tUSDC once; re-running is a no-op", async () => {
    const first = await ops.mint();
    assert.ok(first.tx);
    const sent = await env.rpc
      .getTransaction(
        first.tx as Signature,
        {
          commitment: "confirmed",
          encoding: "json",
          maxSupportedTransactionVersion: 1,
        } as never,
      )
      .send();
    assert.equal(sent?.version, 1); // transaction v1, limits measured by simulation
    assert.equal(sent?.meta?.err, null);
    const m = await fetchMint(env.rpc, first.mint);
    assert.equal(m.programAddress, TOKEN_PROGRAM_ADDRESS);
    assert.equal(m.data.decimals, 6);
    assert.equal(m.data.supply, 0n);
    assert.deepEqual(m.data.mintAuthority, { __option: "Some", value: authority.signer.address });
    const again = await ops.mint();
    assert.equal(again.tx, null);
    assert.equal(again.mint, first.mint);
    assert.equal(state().mint, first.mint);
    assert.equal((await ops.status()).mint?.address, first.mint);
  });

  test("init by a key that is not the upgrade authority is rejected", async () => {
    const stranger = await keypair();
    env.surfnet.fundSol(stranger.signer.address, 1_000_000_000);
    // The script refuses before sending anything...
    await assert.rejects(opsFor(stranger.signer).init(), /not the program's upgrade authority/);
    // ...and the program rejects the instruction itself.
    await expectProgramError(
      (async () =>
        env.send(
          [
            await getInitConfigInstructionAsync({
              authority: stranger.signer,
              mint: (await ops.mintAddress()) as Address,
              programData: env.programData,
              relayer: relayer.signer.address,
              params: QUICK_PARAMS,
            }),
          ],
          stranger.signer,
        ))(),
      BEAGLY_ERROR__UNAUTHORIZED,
    );
    assert.equal((await fetchMaybeConfig(env.rpc, (await findConfigPda())[0])).exists, false);
  });

  test("init sets Config, admin, relayer and Royale settings; re-running is a no-op", async () => {
    const first = await ops.init();
    assert.equal(first.txs.length, 2); // init_config+add_admin+transfer_authority, set_royale_settings
    const c = await fetchConfig(env.rpc, (await findConfigPda())[0]);
    assert.equal(c.data.authority, authority.signer.address);
    assert.equal(c.data.relayer, relayer.signer.address);
    assert.equal(c.data.mint, await ops.mintAddress());
    assert.deepEqual(c.data.admins.slice(0, c.data.adminCount), [authority.signer.address]);
    assert.equal(c.data.paused, 0);
    assert.deepEqual(c.data.params, {
      houseEdgeBps: 300,
      maxLiabilityBps: 100,
      quickDailyLimit: 500n * TUSDC,
      quickRevealTimeoutSecs: 300n,
      quickDealTtlSecs: 7_200n,
    });
    const r = await fetchRoyaleSettings(env.rpc, (await findRoyaleSettingsPda())[0]);
    assert.deepEqual(r.data.params, {
      ...ROYALE_PARAMS,
      allowedEntries: [1n * TUSDC, 5n * TUSDC, 10n * TUSDC, 0n],
    });
    const again = await ops.init();
    assert.deepEqual(again.txs, []);
    const s = await ops.status();
    assert.equal(s.config?.authority, authority.signer.address);
    assert.deepEqual(s.config?.admins, [authority.signer.address]);
    assert.equal(s.royaleSettings?.feeBps, 200);
    assert.equal(s.house?.balance, 0n);
  });

  test("fund-house tops the vault up to the target exactly; re-running is a no-op", async () => {
    const mint = (await ops.mintAddress()) as Address;
    const [house] = await findHousePda();
    const first = await ops.fundHouse(1_000n * TUSDC);
    assert.ok(first.tx);
    assert.equal(first.before, 0n);
    assert.equal(first.after, 1_000n * TUSDC);
    assert.equal(await houseBalance(), 1_000n * TUSDC);
    assert.equal((await fetchHouseVault(env.rpc, house)).data.totalFunded, 1_000n * TUSDC);

    const again = await ops.fundHouse(1_000n * TUSDC);
    assert.equal(again.tx, null);
    assert.equal(await houseBalance(), 1_000n * TUSDC);
    const lower = await ops.fundHouse(500n * TUSDC);
    assert.equal(lower.tx, null);

    // Tokens already in the authority's account are used before anything is minted.
    const [ata] = await findAssociatedTokenPda({
      owner: authority.signer.address,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    await env.send(
      [
        await getCreateAssociatedTokenIdempotentInstructionAsync({
          payer: authority.signer,
          owner: authority.signer.address,
          mint,
        }),
        getMintToInstruction({
          mint,
          token: ata,
          mintAuthority: authority.signer,
          amount: 200n * TUSDC,
        }),
      ],
      authority.signer,
    );
    const more = await ops.fundHouse(1_500n * TUSDC);
    assert.ok(more.tx);
    assert.equal(more.after, 1_500n * TUSDC);
    assert.equal((await fetchToken(env.rpc, ata)).data.amount, 0n);
    assert.equal((await fetchMint(env.rpc, mint)).data.supply, 1_500n * TUSDC);
    assert.equal((await fetchHouseVault(env.rpc, house)).data.totalFunded, 1_500n * TUSDC);
    assert.equal(await houseBalance(), 1_500n * TUSDC);
    await assert.rejects(ops.fundHouse(0n), /positive/);
  });

  test("publish-set publishes the pipeline's set as built; re-running is a no-op", async () => {
    const [row] = await sql`SELECT * FROM card_sets WHERE set_id = ${quickSet}`;
    assert.ok(row);
    assert.equal(row.n_rug, 10);
    const first = await ops.publishSet(quickSet);
    assert.ok(first.tx);
    const cs = await fetchCardSet(env.rpc, (await findCardSetPda(quickSet))[0]);
    assert.equal(cs.data.setId, quickSet);
    assert.equal(cs.data.kind, CardSetKind.Quick);
    assert.equal(Buffer.from(Uint8Array.from(cs.data.merkleRoot)).toString("hex"), row.merkle_root);
    assert.equal(cs.data.leafCount, row.leaf_count);
    assert.equal(cs.data.depth, row.depth);
    assert.equal(cs.data.pRugBps, 5_000); // 10 RUG of 20
    assert.equal(cs.data.ruleVersion, 2); // R6v1 meta-hash code
    assert.equal(cs.data.stake, DEFAULT_QUICK_STAKE);
    assert.equal(cs.data.publisher, authority.signer.address);
    assert.equal(cs.data.usedCount, 0);
    assert.equal(state().sets[String(quickSet)]?.tx, first.tx);

    const again = await ops.publishSet(quickSet);
    assert.equal(again.tx, null);
    assert.equal(state().sets[String(quickSet)]?.tx, first.tx); // the record keeps the first tx

    // The database is only read: published_tx stays empty until filled after the collection.
    const [after] = await sql`SELECT published_tx FROM card_sets WHERE set_id = ${quickSet}`;
    assert.equal(after?.published_tx, null);
  });

  test("a published Practice set reveals a stored leaf against the onchain root", async () => {
    await assert.rejects(ops.publishSet(practiceSet, 2n * TUSDC), /--stake applies to Quick/);
    const res = await ops.publishSet(practiceSet);
    assert.ok(res.tx);
    const cs = await fetchCardSet(env.rpc, res.cardSet);
    assert.equal(cs.data.kind, CardSetKind.Practice);
    assert.equal(cs.data.stake, 0n);
    assert.equal(cs.data.pRugBps, 5_000);
    const [leaf] = await sql`
      SELECT leaf_index, outcome, meta_hash, salt, proof FROM card_set_leaves
      WHERE set_id = ${practiceSet} AND leaf_index = 3`;
    assert.ok(leaf);
    const h = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
    await env.send(
      [
        await getRevealCardInstructionAsync({
          cardSet: res.cardSet,
          leafIndex: 3,
          outcome: leaf.outcome,
          metaHash: h(leaf.meta_hash),
          salt: h(leaf.salt),
          proof: (leaf.proof as string[]).map(h),
        }),
      ],
      relayer.signer,
    );
  });

  test("publish-set refuses an unknown set, a mismatched root and a conflicting onchain set", async () => {
    await assert.rejects(
      ops.publishSet(99_999),
      /set 99999 not found in devnet_init_e2e\.card_sets/,
    );
    await assert.rejects(ops.publishSet(-1), /u32/);
    await assert.rejects(ops.publishSet(tamperedSet), /differs from the root of its leaves/);
    await assert.rejects(ops.publishSet(oldRuleSet), /uses rule R7v1; card sets use R6v1/);
    const r7 = await ops.publishSet(oldRuleSet, undefined, true);
    assert.equal((await fetchCardSet(env.rpc, r7.cardSet)).data.ruleVersion, 1);
    for (const id of [99_999, tamperedSet]) {
      const a = await env.rpc.getAccountInfo((await findCardSetPda(id))[0]).send();
      assert.equal(a.value, null);
    }
    // Someone published this set id onchain with another root: the script refuses to accept it.
    const [row] = await sql`SELECT leaf_count, depth FROM card_sets WHERE set_id = ${squattedSet}`;
    await env.send(
      [
        await getPublishCardSetInstructionAsync({
          admin: authority.signer,
          cardSet: (await findCardSetPda(squattedSet))[0],
          setId: squattedSet,
          kind: CardSetKind.Practice,
          merkleRoot: new Uint8Array(32).fill(7),
          leafCount: row?.leaf_count,
          depth: row?.depth,
          pRugBps: 5_000,
          ruleVersion: 2,
          stake: 0n,
        }),
      ],
      authority.signer,
    );
    await assert.rejects(ops.publishSet(squattedSet), /already published with different values/);
    assert.equal(state().sets[String(squattedSet)], undefined);
  });

  test("status reflects every step", async () => {
    const s = await ops.status();
    assert.equal(s.house?.balance, 1_500n * TUSDC);
    assert.equal(s.house?.totalFunded, 1_500n * TUSDC);
    assert.equal(s.mint?.supply, 1_500n * TUSDC);
    assert.deepEqual(
      s.cardSets.map((c) => [c.setId, c.kind, c.publishedTx !== null]),
      [
        [quickSet, "Quick", true],
        [practiceSet, "Practice", true],
        [squattedSet, "Practice", false],
        [oldRuleSet, "Practice", true],
      ].sort((a, b) => (a[0] as number) - (b[0] as number)),
    );
    assert.equal(
      s.cardSets.find((c) => c.setId === quickSet)?.publishedTx,
      state().sets[String(quickSet)]?.tx,
    );
  });

  test("the CLI runs every subcommand as a no-op on the initialized cluster", async () => {
    const files: Record<string, string> = {};
    for (const [name, k] of Object.entries({ deployer, authority, relayer })) {
      files[name] = join(dir, `${name}.json`);
      writeFileSync(files[name], JSON.stringify(k.bytes));
    }
    const cliEnv = {
      ...process.env,
      BEAGLY_RPC: env.surfnet.rpcUrl,
      BEAGLY_WS: env.surfnet.wsUrl,
      BEAGLY_DEPLOYER: files.deployer,
      BEAGLY_AUTHORITY: files.authority,
      BEAGLY_RELAYER: files.relayer,
      BEAGLY_STATE_FILE: statePath,
      BEAGLY_RPC_INTERVAL_MS: "0",
      DATABASE_URL: DB_URL,
      BEAGLY_DB_SCHEMA: SCHEMA,
    };
    const cli = async (...args: string[]) =>
      (await run(process.execPath, [SCRIPT, ...args], { env: cliEnv })).stdout;
    for (const args of [
      ["mint"],
      ["init"],
      ["fund-house", "1500"],
      ["publish-set", String(quickSet)],
    ]) {
      const out = await cli(...args);
      assert.match(out, /skip/, args.join(" "));
      assert.doesNotMatch(out, /sent /, args.join(" "));
    }
    const status = JSON.parse((await cli("status")).replace(/^[^\n]*\n/, ""));
    assert.equal(status.config.authority, authority.signer.address);
    assert.equal(status.house.balance, (1_500n * TUSDC).toString());
    await assert.rejects(cli("publish-set", "99999"), /not found/);
    await assert.rejects(cli("bogus"), /usage/);
    // No key material in the output or the state file.
    const secret = JSON.stringify(authority.bytes.slice(0, 32)).slice(1, -1);
    assert.ok(!readFileSync(statePath, "utf8").includes(secret));
  });

  test("set-mint-authority hands tUSDC minting to a faucet key; fund-house then mints with it", async () => {
    const mint = (await ops.mintAddress()) as Address;
    const faucet = await keypair();
    const other = await keypair();
    const authorityOf = async () => {
      const m = await fetchMint(env.rpc, mint);
      return m.data.mintAuthority.__option === "Some" ? m.data.mintAuthority.value : null;
    };
    assert.equal(await authorityOf(), authority.signer.address);

    const moved = await ops.setMintAuthority(faucet.signer.address);
    assert.ok(moved.tx);
    assert.equal(await authorityOf(), faucet.signer.address);
    assert.equal(state().mintAuthority, faucet.signer.address);
    // Re-running with the same key is a no-op; another key is refused (the authority key no longer mints).
    assert.equal((await ops.setMintAuthority(faucet.signer.address)).tx, null);
    await assert.rejects(ops.setMintAuthority(other.signer.address), /refusing/);

    // The faucet key mints to a player; the authority key cannot any more.
    const player = await keypair();
    const [playerAta] = await findAssociatedTokenPda({
      owner: player.signer.address,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const create = await getCreateAssociatedTokenIdempotentInstructionAsync({
      payer: authority.signer,
      owner: player.signer.address,
      mint,
    });
    await assert.rejects(
      env.send(
        [
          create,
          getMintToInstruction({
            mint,
            token: playerAta,
            mintAuthority: authority.signer,
            amount: 1n,
          }),
        ],
        authority.signer,
      ),
    );
    await env.send(
      [
        create,
        getMintToInstruction({
          mint,
          token: playerAta,
          mintAuthority: faucet.signer,
          amount: 100n * TUSDC,
        }),
      ],
      authority.signer,
    );
    assert.equal((await fetchToken(env.rpc, playerAta)).data.amount, 100n * TUSDC);

    // fund-house needs the faucet key now: refused without it, works with it.
    const before = (await houseBalance()) ?? 0n;
    await assert.rejects(ops.fundHouse(before + 100n * TUSDC), /BEAGLY_MINTER/);
    const withMinter = createDevnetInit(
      {
        rpcUrl: env.surfnet.rpcUrl,
        wsUrl: env.surfnet.wsUrl,
        statePath,
        rpcIntervalMs: 0,
        log: (l) => logs.push(l),
      },
      {
        deployer: deployer.signer,
        authority: authority.signer,
        relayer: relayer.signer.address,
        minter: faucet.signer,
      },
    );
    const funded = await withMinter.fundHouse(before + 100n * TUSDC);
    assert.ok(funded.tx);
    assert.equal(await houseBalance(), before + 100n * TUSDC);
    // Config is untouched: the authority is still the config authority and admin.
    const s = await ops.status();
    assert.equal(s.config?.authority, authority.signer.address);
    assert.equal(s.mint?.mintAuthority, faucet.signer.address);

    // Rotation to a key generated on the backend server: only BEAGLY_MINTER (the current faucet
    // key) can sign it; without it the script refuses.
    const server = await keypair();
    await assert.rejects(ops.setMintAuthority(server.signer.address), /BEAGLY_MINTER \(not set\)/);
    const rotated = await withMinter.setMintAuthority(server.signer.address);
    assert.ok(rotated.tx);
    assert.equal(await authorityOf(), server.signer.address);
    assert.equal((await withMinter.setMintAuthority(server.signer.address)).tx, null);
    await assert.rejects(withMinter.setMintAuthority(other.signer.address), /refusing/);
    // The old faucet key can no longer mint; the server key can.
    await assert.rejects(
      env.send(
        [
          getMintToInstruction({
            mint,
            token: playerAta,
            mintAuthority: faucet.signer,
            amount: 1n,
          }),
        ],
        authority.signer,
      ),
    );
    await env.send(
      [getMintToInstruction({ mint, token: playerAta, mintAuthority: server.signer, amount: 1n })],
      authority.signer,
    );
    assert.equal((await fetchToken(env.rpc, playerAta)).data.amount, 100n * TUSDC + 1n);
  });

  test("set-relayer points Config.relayer at a new key, once; only the Config authority can", async () => {
    const configPda = (await findConfigPda())[0];
    const before = (await fetchConfig(env.rpc, configPda)).data;
    const next = await keypair();
    const moved = await ops.setRelayer(next.signer.address);
    assert.ok(moved.tx);
    const after = (await fetchConfig(env.rpc, configPda)).data;
    assert.equal(after.relayer, next.signer.address);
    assert.equal(after.authority, before.authority);
    assert.equal(after.mint, before.mint);
    assert.equal((await ops.setRelayer(next.signer.address)).tx, null);
    // A key that is not the Config authority is refused before anything is sent.
    const stranger = await keypair();
    const asStranger = createDevnetInit(
      { rpcUrl: env.surfnet.rpcUrl, wsUrl: env.surfnet.wsUrl, statePath, rpcIntervalMs: 0 },
      { deployer: deployer.signer, authority: stranger.signer, relayer: next.signer.address },
    );
    await assert.rejects(asStranger.setRelayer(stranger.signer.address), /refusing/);
    assert.equal((await fetchConfig(env.rpc, configPda)).data.relayer, next.signer.address);
    // Put the original relayer back so later runs of this suite start from the same state.
    await ops.setRelayer(before.relayer);
    assert.equal((await fetchConfig(env.rpc, configPda)).data.relayer, before.relayer);
  });

  test("add-admin lists a new admin once; only the Config authority can", async () => {
    const configPda = (await findConfigPda())[0];
    const admins = async () => {
      const c = (await fetchConfig(env.rpc, configPda)).data;
      return c.admins.slice(0, c.adminCount);
    };
    const before = await admins();
    const next = await keypair();
    const added = await ops.addAdmin(next.signer.address);
    assert.ok(added.tx);
    assert.deepEqual(await admins(), [...before, next.signer.address]);
    assert.equal((await ops.addAdmin(next.signer.address)).tx, null);
    assert.equal((await admins()).length, before.length + 1);
    const stranger = await keypair();
    const asStranger = createDevnetInit(
      { rpcUrl: env.surfnet.rpcUrl, wsUrl: env.surfnet.wsUrl, statePath, rpcIntervalMs: 0 },
      { deployer: deployer.signer, authority: stranger.signer, relayer: next.signer.address },
    );
    await assert.rejects(asStranger.addAdmin(stranger.signer.address), /refusing/);
    assert.ok(!(await admins()).includes(stranger.signer.address));
  });
});

describe("devnet-init helpers", () => {
  test("RPC requests are retried on HTTP 429 and not on other client errors", async () => {
    let calls = 0;
    let mode: "429" | "400" = "429";
    const server = createServer((req, res) => {
      calls++;
      req.resume();
      req.on("end", () => {
        if (mode === "400" || calls <= 2) {
          res.writeHead(mode === "400" ? 400 : 429).end("no");
          return;
        }
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ jsonrpc: "2.0", id: 0, result: "GENESIS" }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    try {
      const signer = await createKeyPairSignerFromPrivateKeyBytes(randomBytes(32));
      const { rpc } = createDevnetInit(
        { rpcUrl: `http://127.0.0.1:${port}`, statePath: "/nonexistent", rpcIntervalMs: 0 },
        { deployer: signer, authority: signer, relayer: signer.address },
      );
      assert.equal(await rpc.getGenesisHash().send(), "GENESIS");
      assert.equal(calls, 3);
      mode = "400";
      calls = 0;
      await assert.rejects(rpc.getGenesisHash().send());
      assert.equal(calls, 1);
    } finally {
      server.close();
    }
  });

  test("tUSDC amounts parse exactly and p_rug rounds down", () => {
    assert.equal(parseTusdc("1"), 1_000_000n);
    assert.equal(parseTusdc("2.5"), 2_500_000n);
    assert.equal(parseTusdc("0.000001"), 1n);
    for (const bad of ["", "-1", "1.0000001", "1e3", "abc"]) assert.throws(() => parseTusdc(bad));
    assert.equal(pRugBps(10, 20), 5_000);
    assert.equal(pRugBps(1, 3), 3_333);
  });
});
