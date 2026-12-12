// Upgrade in place through the BPF Upgradeable Loader, with live state.
//
// v1 is target/deploy/beagly.so; v2 is target/deploy/beagly-upgrade-probe.so, the same source
// built with the test-only `upgrade-probe` feature (withdraw logs "beagly:upgrade-probe"), so the
// test can tell which binary runs. v2 is a little larger, so the upgrade also extends ProgramData.
// The upgrade itself runs scripts/program.sh (the same script as `pnpm upgrade:devnet`) against
// the surfnet: real InitializeBuffer / Write / ExtendProgram / Upgrade transactions via the
// Solana CLI, which must be on PATH.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  BEAGLY_PROGRAM_ADDRESS,
  CardSetKind,
  fetchCardSet,
  fetchConfig,
  fetchHouseVault,
  fetchPlayerAccount,
  fetchQuickDeal,
  findHousePda,
  findQuickDealPda,
  getAddAdminInstructionAsync,
  getQuickDrawInstruction,
  getQuickPredictInstructionAsync,
  getQuickRequestDealInstructionAsync,
  getQuickSettleInstructionAsync,
  getWithdrawInstructionAsync,
  quickPayout,
} from "@beagly/client";
import {
  AccountRole,
  type Address,
  address,
  createKeyPairSignerFromBytes,
  getAddressDecoder,
  getAddressEncoder,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import {
  bootstrap,
  type Env,
  newPlayer,
  type Player,
  publish,
  startEnv,
  type TestSet,
  testSetWithRugs,
  USDC,
} from "./harness.ts";

const run = promisify(execFile);
const LOADER_V3 = address("BPFLoaderUpgradeab1e11111111111111111111111");
const RENT = address("SysvarRent111111111111111111111111111111111");
const CLOCK = address("SysvarC1ock11111111111111111111111111111111");
const CONTRACT = fileURLToPath(new URL("..", import.meta.url));
const V1 = join(CONTRACT, "target/deploy/beagly.so");
const V2 = join(CONTRACT, "target/deploy/beagly-upgrade-probe.so");
const PROGRAM_KEYPAIR = join(CONTRACT, "target/deploy/beagly-keypair.json");
/** ProgramData: u32 tag, u64 slot, Option<Pubkey> authority, then the program bytes. */
const PD_HEADER = 45;
/** Buffer: u32 tag, Option<Pubkey> authority, then the program bytes. */
const BUFFER_HEADER = 37;
const STAKE = 2n * USDC;
const PROBE = "beagly:upgrade-probe";

let env: Env;
let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "beagly-upgrade-"));
});
after(() => {
  env?.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** A fresh keypair file (Solana CLI format) and its signer. */
async function keypairFile(name: string): Promise<{ path: string; signer: KeyPairSigner }> {
  const path = join(dir, `${name}.json`);
  await run("solana-keygen", ["new", "--no-bip39-passphrase", "--silent", "--force", "-o", path]);
  const bytes = new Uint8Array(JSON.parse(readFileSync(path, "utf8")) as number[]);
  return { path, signer: await createKeyPairSignerFromBytes(bytes) };
}

/** scripts/program.sh against this surfnet. Resolves with stdout; rejects with stderr. */
async function programSh(
  e: Env,
  cmd: string,
  vars: Record<string, string>,
): Promise<{ stdout: string; stderr: string }> {
  return run("bash", [join(CONTRACT, "scripts/program.sh"), cmd], {
    env: { ...process.env, BEAGLY_CLUSTER: e.surfnet.rpcUrl, BEAGLY_WS: e.surfnet.wsUrl, ...vars },
    maxBuffer: 16 * 1024 * 1024,
  });
}

async function raw(e: Env, account: Address): Promise<Buffer> {
  const acc = await e.rpc.getAccountInfo(account, { encoding: "base64" }).send();
  if (!acc.value) throw new Error(`account ${account} missing`);
  return Buffer.from(acc.value.data[0], "base64");
}

async function programDataAddress(e: Env): Promise<Address> {
  return getAddressDecoder().decode((await raw(e, BEAGLY_PROGRAM_ADDRESS)).subarray(4, 36));
}

/** Upgrade authority stored in ProgramData, or null when the program is final. */
function upgradeAuthority(pd: Buffer): Address | null {
  return pd[12] === 1 ? getAddressDecoder().decode(pd.subarray(13, 45)) : null;
}

/** Loader v3 `SetAuthority` (tag 4) on ProgramData. */
function setAuthorityIx(programData: Address, current: KeyPairSigner, next: Address): Instruction {
  return {
    programAddress: LOADER_V3,
    accounts: [
      { address: programData, role: AccountRole.WRITABLE },
      { address: current.address, role: AccountRole.READONLY_SIGNER, signer: current },
      { address: next, role: AccountRole.READONLY },
    ],
    data: new Uint8Array([4, 0, 0, 0]),
  } as Instruction;
}

/** Loader v3 `Upgrade` (tag 3). */
function upgradeIx(
  programData: Address,
  buffer: Address,
  spill: Address,
  authority: KeyPairSigner,
): Instruction {
  return {
    programAddress: LOADER_V3,
    accounts: [
      { address: programData, role: AccountRole.WRITABLE },
      { address: BEAGLY_PROGRAM_ADDRESS, role: AccountRole.WRITABLE },
      { address: buffer, role: AccountRole.WRITABLE },
      { address: spill, role: AccountRole.WRITABLE },
      { address: RENT, role: AccountRole.READONLY },
      { address: CLOCK, role: AccountRole.READONLY },
      { address: authority.address, role: AccountRole.READONLY_SIGNER, signer: authority },
    ],
    data: new Uint8Array([3, 0, 0, 0]),
  } as Instruction;
}

/** Puts a loader-owned buffer holding `so`, with buffer authority `authority`. */
async function bufferWith(e: Env, so: Uint8Array, authority: Address): Promise<Address> {
  const { signer } = await keypairFile(`buffer-${Date.now()}`);
  const data = new Uint8Array(BUFFER_HEADER + so.length);
  data[0] = 1; // UpgradeableLoaderState::Buffer
  data[4] = 1;
  data.set(getAddressEncoder().encode(authority), 5);
  data.set(so, BUFFER_HEADER);
  const lamports = await e.rpc.getMinimumBalanceForRentExemption(BigInt(data.length)).send();
  e.surfnet.setAccount(signer.address, Number(lamports), data, LOADER_V3);
  return signer.address;
}

/** The send error and its causes, flattened to text (logs included). */
async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const parts: string[] = [];
    let cur: unknown = e;
    while (cur) {
      parts.push(String(cur));
      const ctx = (cur as { context?: unknown }).context;
      if (ctx) parts.push(JSON.stringify(ctx, (_, v) => (typeof v === "bigint" ? `${v}` : v)));
      cur = (cur as { cause?: unknown }).cause;
    }
    return parts.join("\n");
  }
  throw new Error("expected the transaction to fail, but it succeeded");
}

async function logsOf(e: Env, signature: string): Promise<string[]> {
  const tx = await e.rpc
    .getTransaction(signature as Parameters<typeof e.rpc.getTransaction>[0], {
      commitment: "confirmed",
      encoding: "json",
      maxSupportedTransactionVersion: 0,
    })
    .send();
  return [...(tx?.meta?.logMessages ?? [])];
}

test("scripts/program.sh deploy keeps an upgrade authority (never final)", async (t) => {
  const { stdout: declared } = await run("solana", ["address", "-k", PROGRAM_KEYPAIR]).catch(
    () => ({ stdout: "" }),
  );
  if (declared.trim() !== BEAGLY_PROGRAM_ADDRESS) {
    t.skip(`${PROGRAM_KEYPAIR} is not the keypair of ${BEAGLY_PROGRAM_ADDRESS} on this machine`);
    return;
  }
  // A surfnet without the program: the script deploys it from the program keypair.
  const fresh = await startEnv({ deploy: false });
  try {
    const deployer = await keypairFile("deployer");
    fresh.surfnet.fundSol(deployer.signer.address, 100_000_000_000);
    const vars = { BEAGLY_DEPLOYER: deployer.path, BEAGLY_PROGRAM_KEYPAIR: PROGRAM_KEYPAIR };
    await programSh(fresh, "deploy", vars);
    const program = await fresh.rpc
      .getAccountInfo(BEAGLY_PROGRAM_ADDRESS, { encoding: "base64" })
      .send();
    assert.equal(program.value?.owner, LOADER_V3);
    assert.equal(program.value?.executable, true);
    const pd = await raw(fresh, await programDataAddress(fresh));
    assert.equal(upgradeAuthority(pd), deployer.signer.address);
    const so = readFileSync(V1);
    assert.equal(pd.length, PD_HEADER + so.length, "max-len defaults to the binary size");
    assert.ok(pd.subarray(PD_HEADER).equals(so));
    // A second deploy to the same id is refused; upgrades go through `upgrade`.
    await assert.rejects(programSh(fresh, "deploy", vars), /already exists on .*; use upgrade/);
  } finally {
    fresh.stop();
  }
});

test("upgrade in place keeps the program id and every account, and only the authority can upgrade", async () => {
  env = await startEnv();
  const { admin } = await bootstrap(env, 1_000n * USDC);
  const set: TestSet = testSetWithRugs(1, 100, 60, 7);
  const cardSet = await publish(env, admin, set, CardSetKind.Quick, STAKE);
  const p: Player = await newPlayer(env, 100n * USDC, 100n * USDC, 50n * USDC);
  const [house] = await findHousePda();

  // A Quick deal requested and drawn on v1, predicted and settled on v2.
  const [quickDeal] = await findQuickDealPda(p.account, 0n);
  await env.send(
    [
      await getQuickRequestDealInstructionAsync({
        signer: p.session,
        payer: env.relayer,
        playerAccount: p.account,
        cardSet,
        quickDeal,
        count: 1,
      }),
    ],
    env.relayer,
  );
  await env.advanceSlots(3);
  await env.send([getQuickDrawInstruction({ quickDeal, cardSet })], env.relayer);

  const programData = await programDataAddress(env);
  const accounts = [env.config, house, cardSet, p.account, quickDeal];
  const before = await Promise.all(accounts.map((a) => raw(env, a)));
  const pdBefore = await raw(env, programData);
  const slotBefore = pdBefore.readBigUInt64LE(4);
  const v1 = readFileSync(V1);
  const v2 = readFileSync(V2);
  assert.ok(pdBefore.subarray(PD_HEADER, PD_HEADER + v1.length).equals(v1), "v1 is deployed");
  assert.ok(!v1.equals(v2) && v2.toString("latin1").includes(PROBE), "v2 is the probe build");
  assert.ok(v2.length > pdBefore.length - PD_HEADER, "v2 needs a larger ProgramData");

  // The config authority and the upgrade authority are separate roles: hand the upgrade
  // authority to a new key (as one would to a multisig) with the loader's SetAuthority.
  const upgrader = await keypairFile("upgrader");
  env.surfnet.fundSol(upgrader.signer.address, 100_000_000_000);
  await env.send(
    [setAuthorityIx(programData, env.authority, upgrader.signer.address)],
    env.authority,
  );
  assert.equal(upgradeAuthority(await raw(env, programData)), upgrader.signer.address);

  // Nobody else can upgrade: the loader rejects an Upgrade signed by another key, even with a
  // buffer that key controls, and the script refuses before sending anything. The buffers hold
  // v1 so that they fit ProgramData and the authority check is the one that fails.
  const mallory = await keypairFile("mallory");
  env.surfnet.fundSol(mallory.signer.address, 100_000_000_000);
  const evilBuffer = await bufferWith(env, v1, mallory.signer.address);
  const err = await failure(
    env.send(
      [upgradeIx(programData, evilBuffer, mallory.signer.address, mallory.signer)],
      mallory.signer,
    ),
  );
  assert.match(err, /Incorrect authority|IncorrectAuthority|INCORRECT_AUTHORITY/i);
  // The old authority no longer can either.
  const oldBuffer = await bufferWith(env, v1, env.authority.address);
  assert.match(
    await failure(
      env.send(
        [upgradeIx(programData, oldBuffer, env.authority.address, env.authority)],
        env.authority,
      ),
    ),
    /Incorrect authority/i,
  );
  await assert.rejects(
    programSh(env, "upgrade", {
      BEAGLY_DEPLOYER: mallory.path,
      BEAGLY_PROGRAM_ID: BEAGLY_PROGRAM_ADDRESS,
      BEAGLY_SO: V2,
      BEAGLY_ALLOW_PROBE: "1",
    }),
    /upgrade authority is .*, not /,
  );
  assert.equal((await raw(env, programData)).readBigUInt64LE(4), slotBefore, "not upgraded");

  // The authority upgrades in place. The loader refuses to extend a program in the slot it was
  // deployed in, so let a few slots pass first (always true on a real cluster).
  await env.advanceSlots(5);
  const { stdout } = await programSh(env, "upgrade", {
    BEAGLY_DEPLOYER: upgrader.path,
    BEAGLY_PROGRAM_ID: BEAGLY_PROGRAM_ADDRESS,
    BEAGLY_SO: V2,
    BEAGLY_ALLOW_PROBE: "1",
  });
  console.log(stdout.trim());
  assert.match(stdout, /Extending ProgramData by 10240 bytes/);

  const program = await env.rpc
    .getAccountInfo(BEAGLY_PROGRAM_ADDRESS, { encoding: "base64" })
    .send();
  assert.equal(program.value?.owner, LOADER_V3);
  assert.equal(program.value?.executable, true);
  assert.equal(await programDataAddress(env), programData, "same program id and ProgramData");
  const pdAfter = await raw(env, programData);
  assert.ok(pdAfter.readBigUInt64LE(4) > slotBefore, "deploy slot moved");
  assert.equal(upgradeAuthority(pdAfter), upgrader.signer.address, "still upgradeable");
  assert.ok(pdAfter.subarray(PD_HEADER, PD_HEADER + v2.length).equals(v2), "v2 is deployed");

  // Every account is byte-for-byte what v1 left, and decodes through @beagly/client.
  const afterUpgrade = await Promise.all(accounts.map((a) => raw(env, a)));
  for (const [i, b] of afterUpgrade.entries()) {
    assert.ok(b.equals(before[i] as Buffer), `${accounts[i]} unchanged`);
  }
  const config = (await fetchConfig(env.rpc, env.config)).data;
  assert.equal(config.version, 1);
  assert.equal(config.authority, env.authority.address, "config authority untouched");
  assert.equal(config.relayer, env.relayer.address);
  assert.equal((await fetchHouseVault(env.rpc, house)).data.version, 1);
  const cs = (await fetchCardSet(env.rpc, cardSet)).data;
  assert.equal(cs.version, 1);
  assert.equal(cs.stake, STAKE);
  assert.ok(cs.reserved.every((b) => b === 0));
  const pa = (await fetchPlayerAccount(env.rpc, p.account)).data;
  assert.equal(pa.version, 1);
  assert.equal(pa.balance, 100n * USDC);
  assert.equal(pa.sessionKey, p.session.address);
  assert.equal((await fetchQuickDeal(env.rpc, quickDeal)).data.version, 1);

  // v2 serves the v1 state: predict + settle the deal drawn before the upgrade...
  const leaf = (await fetchQuickDeal(env.rpc, quickDeal)).data.cards[0] as number;
  const truth = set.outcomes[leaf] as number;
  await env.send(
    [
      await getQuickPredictInstructionAsync({
        signer: p.session,
        houseToken: env.houseToken,
        playerAccount: p.account,
        quickDeal,
        cardSet,
        cardIndex: 0,
        side: truth,
      }),
      await getQuickSettleInstructionAsync({
        playerAccount: p.account,
        quickDeal,
        cardSet,
        mint: env.mint,
        poolToken: env.poolToken,
        houseToken: env.houseToken,
        cardIndex: 0,
        ...set.reveal(leaf),
      }),
    ],
    env.relayer,
  );
  const balance = 100n * USDC - STAKE + quickPayout(STAKE, truth, set.pRugBps, 300);
  assert.equal((await fetchPlayerAccount(env.rpc, p.account)).data.balance, balance);

  // ...withdraw runs the new code (its probe log line)...
  const sent = await env.send(
    [
      await getWithdrawInstructionAsync({
        owner: p.owner,
        playerAccount: p.account,
        mint: env.mint,
        destination: p.ownerToken,
        poolToken: env.poolToken,
        amount: 10n * USDC,
      }),
    ],
    env.relayer,
  );
  assert.ok((await logsOf(env, sent.signature)).some((l) => l.includes(PROBE)));
  assert.equal((await fetchPlayerAccount(env.rpc, p.account)).data.balance, balance - 10n * USDC);
  assert.equal(await env.tokenBalance(p.ownerToken), 10n * USDC);

  // ...and the config authority (not the upgrade authority) still runs admin instructions.
  const another = await env.wallet();
  await env.send(
    [await getAddAdminInstructionAsync({ authority: env.authority, admin: another.address })],
    env.authority,
  );
  assert.equal((await fetchConfig(env.rpc, env.config)).data.adminCount, 2);
});
