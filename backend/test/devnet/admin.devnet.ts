import {
  createKeyPairSignerFromBytes,
  getBase58Decoder,
  getTransactionDecoder,
  partiallySignTransaction,
  signBytes,
  type Transaction,
} from "@solana/kit";
import { adminApi, createAdmin, createAdminAuth } from "../../src/admin/index.ts";
import { openDb } from "../../src/data/db.ts";
import { env } from "../../src/env.ts";
import { migrateGame } from "../../src/game/migrate.ts";
import { createRetryingRpc } from "../../src/relay/rpc.ts";
import { createSender } from "../../src/relay/send.ts";

const GAME = process.env.ADMIN_PROOF_SCHEMA ?? "game_devnet_rooms";
if (!env.DATABASE_URL || !env.SCHEDULER_SECRET_KEY)
  throw new Error("needs DATABASE_URL and SCHEDULER_SECRET_KEY (an admin key)");

const rpc = createRetryingRpc(env.SOLANA_RPC_URL);
const signer = await createKeyPairSignerFromBytes(env.SCHEDULER_SECRET_KEY);
const keyOf = async (k?: Uint8Array) =>
  k ? (await createKeyPairSignerFromBytes(k)).address : undefined;
const dataset = openDb(env.DATASET_DATABASE_URL ?? env.DATABASE_URL, env.DATASET_SCHEMA, {
  readOnly: true,
});
const game = openDb(env.DATABASE_URL, GAME);
await migrateGame(game, GAME);
const admin = createAdmin({
  rpc,
  dataset,
  game,
  keys: {
    relayer: await keyOf(env.RELAYER_SECRET_KEY),
    faucet: await keyOf(env.FAUCET_SECRET_KEY),
    scheduler: signer.address,
  },
});
const app = adminApi(
  admin,
  createAdminAuth({ domain: "localhost", uri: "http://localhost", isAdmin: admin.isAdmin }),
);
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const res = await app.request(path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (res.status !== 200) throw new Error(`${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
};

const ch = await call("POST", "/v1/admin/auth/challenge", { wallet: signer.address });
const signature = getBase58Decoder().decode(
  await signBytes(signer.keyPair.privateKey, new TextEncoder().encode(ch.message as string)),
);
const { token } = (await call("POST", "/v1/admin/auth/verify", {
  wallet: signer.address,
  message: ch.message,
  signature,
})) as { token: string };

const overview = (await call("GET", "/v1/admin/overview", undefined, token)) as {
  config: { paused: number };
};
const sets = await call("GET", "/v1/admin/sets", undefined, token);

const prepared = (await call(
  "POST",
  "/v1/admin/actions/set_pause",
  { params: { paused: overview.config.paused } },
  token,
)) as { id: number; tx: string; simulation: unknown };
const tx = getTransactionDecoder().decode(new Uint8Array(Buffer.from(prepared.tx, "base64")));
const signed = await partiallySignTransaction([signer.keyPair], tx as Transaction);
const { confirm } = createSender({
  rpc,
  payer: signer,
  confirmTimeoutMs: 60_000,
  minLamports: 0n,
  log: (l) => console.error(l),
});
const sig = await confirm(signed as Parameters<typeof confirm>[0], "set_pause");
let confirmed: unknown;
for (let i = 0; i < 10 && !confirmed; i++) {
  try {
    confirmed = await call(
      "POST",
      `/v1/admin/actions/${prepared.id}/confirm`,
      { signature: sig },
      token,
    );
  } catch (e) {
    if (!String(e).includes("not_found")) throw e;
    await new Promise((r) => setTimeout(r, 3_000));
  }
}
const log = await call("GET", "/v1/admin/log?limit=2", undefined, token);
console.log(
  JSON.stringify(
    {
      overview,
      sets,
      prepared: { id: prepared.id, simulation: prepared.simulation },
      confirmed,
      log,
    },
    null,
    2,
  ),
);
await dataset.end();
await game.end();
