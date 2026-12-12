import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  BEAGLY_ERROR__COMMITMENT_MISMATCH,
  BEAGLY_ERROR__UNAUTHORIZED,
  CardSetKind,
  fetchCardSet,
  fetchConfig,
  fetchHouseVault,
  findHousePda,
  getInitConfigInstructionAsync,
  getRevealCardInstructionAsync,
} from "@beagly/client";
import {
  bootstrap,
  DEFAULT_PARAMS,
  type Env,
  expectProgramError,
  publish,
  startEnv,
  testSetWithRugs,
  USDC,
} from "./harness.ts";

let env: Env;
before(async () => {
  env = await startEnv();
});
after(() => env.stop());

test("only the upgrade authority can initialize the config", async () => {
  const mallory = await env.wallet();
  await expectProgramError(
    (async () =>
      env.send(
        [
          await getInitConfigInstructionAsync({
            authority: mallory,
            mint: env.mint,
            programData: env.programData,
            relayer: env.relayer.address,
            params: DEFAULT_PARAMS,
          }),
        ],
        mallory,
      ))(),
    BEAGLY_ERROR__UNAUTHORIZED,
  );
});

test("config, admin, house and card sets are set up onchain", async () => {
  const { admin } = await bootstrap(env, 1_000n * USDC);
  const config = await fetchConfig(env.rpc, env.config);
  assert.equal(config.data.authority, env.authority.address);
  assert.equal(config.data.relayer, env.relayer.address);
  assert.equal(config.data.adminCount, 1);
  assert.equal(config.data.admins[0], admin.address);
  assert.equal(await env.tokenBalance(env.houseToken), 1_000n * USDC);
  const [house] = await findHousePda();
  assert.equal((await fetchHouseVault(env.rpc, house)).data.totalFunded, 1_000n * USDC);

  const kinds = [CardSetKind.Practice, CardSetKind.Quick, CardSetKind.Royale] as const;
  for (const [i, kind] of kinds.entries()) {
    const set = testSetWithRugs(i + 1, 100, 60, 7);
    const stake = kind === CardSetKind.Quick ? USDC : 0n;
    // Publishing is for the Config authority only: a listed admin is refused.
    await expectProgramError(publish(env, admin, set, kind, stake), BEAGLY_ERROR__UNAUTHORIZED);
    const addr = await publish(env, env.authority, set, kind, stake);
    const s = (await fetchCardSet(env.rpc, addr)).data;
    assert.deepEqual(new Uint8Array(s.merkleRoot), set.root);
    assert.equal(s.kind, kind);
    assert.equal(s.leafCount, 100);
    assert.equal(s.stake, stake);
  }
});

test("practice reveal_card proves an outcome at depth 14 and rejects a wrong one", async () => {
  const admin = env.authority;
  const set = testSetWithRugs(10, 16_384, 9_830, 14);
  const cardSet = await publish(env, admin, set, CardSetKind.Practice);
  const r = set.reveal(12_345);
  const sent = await env.send(
    [await getRevealCardInstructionAsync({ cardSet, ...r })],
    env.relayer,
  );
  console.log(`CU reveal_card (depth 14, surfnet): ${sent.computeUnits}`);
  assert.ok(sent.computeUnits > 0 && sent.computeUnits < 200_000);
  await expectProgramError(
    (async () =>
      env.send(
        [
          await getRevealCardInstructionAsync({
            cardSet,
            ...r,
            outcome: r.outcome === 1 ? 0 : 1,
          }),
        ],
        env.relayer,
      ))(),
    BEAGLY_ERROR__COMMITMENT_MISMATCH,
  );
});
