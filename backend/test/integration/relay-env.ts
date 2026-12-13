import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  CardSetKind,
  fetchPlayerAccount,
  findCardSetPda,
  findQuickDealPda,
  getPublishCardSetInstructionAsync,
  getQuickPredictInstructionAsync,
  getQuickRequestDealInstructionAsync,
} from "@beagly/client";
import {
  type Address,
  appendTransactionMessageInstructions,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  type Instruction,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import {
  bootstrap,
  type Env,
  newPlayer,
  type Player,
  startEnv,
  USDC,
} from "../../../contract/tests-e2e/harness.ts";
import { openDb, type Sql } from "../../src/data/db.ts";
import { dropSchema, migrate } from "../../src/data/migrate.ts";
import { createCardSet } from "../../src/data/sets.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { relayApi } from "../../src/relay/index.ts";
import { createRelayer, type RelayLimitsConfig } from "../../src/relay/relayer.ts";
import { seedDataset } from "./api-seed.ts";

export const PROGRAM_SO = fileURLToPath(
  new URL("../../../contract/target/deploy/beagly.so", import.meta.url),
);
export const haveProgram = existsSync(PROGRAM_SO);
export const DB_URL = process.env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly";
export const STAKE = 1n * USDC;

export interface RelayEnv {
  env: Env;
  ds: Sql;
  gs: Sql;
  setId: number;
  cardSet: Address;
  app: ReturnType<typeof relayApi>;
  relayer: ReturnType<typeof createRelayer>;
  close(): Promise<void>;
}

export async function startRelayEnv(
  name: string,
  o: {
    pools?: number;
    quickSize?: number;
    limits?: Partial<RelayLimitsConfig>;
    /** Runs before each wait for a seed slot (e.g. to throw a 429 once). */
    beforeSlotWait?: () => void;
  } = {},
): Promise<RelayEnv> {
  const DS = `dataset_it_${name}`;
  const GS = `game_it_${name}`;
  const ds = openDb(DB_URL, DS);
  const gs = openDb(DB_URL, GS);
  await dropSchema(ds, DS);
  await dropSchema(gs, GS);
  await migrate(ds, DS);
  await migrateGame(gs, GS);
  await seedDataset(ds, o.pools ?? 24);
  const set = await createCardSet(
    { sql: ds, log: () => {} },
    { kind: "quick", size: o.quickSize ?? 12, seed: `relay-${name}`, saltKeyHex: "33".repeat(32) },
  );
  const env = await startEnv();
  await bootstrap(env, 10_000n * USDC);
  // publish_card_set needs the Config authority; a plain admin is refused.
  const [cardSet] = await findCardSetPda(set.setId);
  const sent = await env.send(
    [
      await getPublishCardSetInstructionAsync({
        admin: env.authority,
        cardSet,
        setId: set.setId,
        kind: CardSetKind.Quick,
        merkleRoot: new Uint8Array(Buffer.from(set.root, "hex")),
        leafCount: set.size,
        depth: set.depth,
        pRugBps: Math.floor((set.nRug * 10_000) / set.size),
        ruleVersion: 1,
        stake: STAKE,
      }),
    ],
    env.authority,
  );
  await ds`UPDATE card_sets SET published_tx = ${sent.signature} WHERE set_id = ${set.setId}`;
  const relayer = createRelayer({
    rpc: env.rpc,
    relayer: env.relayer,
    dataset: ds,
    game: gs,
    limits: { confirmTimeoutMs: 20_000, ...o.limits },
    log: () => {},
    waitForSlot: async (slot) => {
      o.beforeSlotWait?.();
      const { slot: now } = await env.clock();
      if (now <= slot + 2n) env.surfnet.timeTravelToSlot(Number(slot) + 3);
    },
  });
  return {
    env,
    ds,
    gs,
    setId: set.setId,
    cardSet,
    relayer,
    app: relayApi(relayer),
    async close() {
      env.stop();
      await dropSchema(ds, DS);
      await dropSchema(gs, GS);
      await ds.end();
      await gs.end();
    },
  };
}

export const player = (r: RelayEnv, deposit = 20n * USDC): Promise<Player> =>
  newPlayer(r.env, deposit, deposit, deposit);

export async function wireOf(r: RelayEnv, ixs: Instruction[], feePayer?: Address) {
  const { value: blockhash } = await r.env.rpc.getLatestBlockhash().send();
  const tx = await partiallySignTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) =>
        setTransactionMessageFeePayerSigner(createNoopSigner(feePayer ?? r.env.relayer.address), m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
    ),
  );
  return getBase64EncodedWireTransaction(tx);
}

export async function dealTx(r: RelayEnv, p: Player, count = 2) {
  const acc = (await fetchPlayerAccount(r.env.rpc, p.account, { commitment: "confirmed" })).data;
  const [quickDeal] = await findQuickDealPda(p.account, acc.dealSeq);
  const ix = await getQuickRequestDealInstructionAsync({
    signer: p.session,
    payer: createNoopSigner(r.env.relayer.address),
    playerAccount: p.account,
    cardSet: r.cardSet,
    quickDeal,
    count,
  });
  return { quickDeal, wire: await wireOf(r, [ix]) };
}

export async function predictTx(
  r: RelayEnv,
  p: Player,
  quickDeal: Address,
  cardIndex: number,
  side: number,
  signer = p.session,
) {
  const ix = await getQuickPredictInstructionAsync({
    signer,
    houseToken: r.env.houseToken,
    playerAccount: p.account,
    quickDeal,
    cardSet: r.cardSet,
    cardIndex,
    side,
  });
  return wireOf(r, [ix]);
}

let ipSeq = 0;

export async function post<T>(r: RelayEnv, path: string, tx: string, ip?: string) {
  const res = await r.app.request(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip ?? `100.64.${(++ipSeq >> 8) & 255}.${ipSeq & 255}`,
    },
    body: JSON.stringify({ tx }),
  });
  return { status: res.status, body: (await res.json()) as T };
}
