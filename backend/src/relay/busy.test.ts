import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateKeyPairSigner,
  type Rpc,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  SolanaError,
  type SolanaRpcApi,
} from "@solana/kit";
import type { Sql } from "../data/db.ts";
import { createFaucet, faucetApi } from "../faucet/index.ts";
import { roomsApi } from "../rooms/index.ts";
import type { Rooms } from "../rooms/service.ts";
import { type Relayer, relayApi } from "./index.ts";

const busy = () =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(),
    message: "Too Many Requests",
    statusCode: 429,
  });

/** Every RPC method answers 429, like the public devnet endpoint under load. */
const limitedRpc = new Proxy(
  {},
  {
    get: () => () => ({
      send: async () => {
        throw busy();
      },
    }),
  },
) as Rpc<SolanaRpcApi>;

const post = (body: unknown) =>
  ({
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "100.70.0.9" },
    body: JSON.stringify(body),
  }) satisfies RequestInit & { method: string };

async function expectBusy(res: Response) {
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "5");
  const body = (await res.json()) as { error: { code: string } };
  assert.equal(body.error.code, "rpc_busy");
}

test("relay: an upstream 429 is a 503 rpc_busy, not a 500", async () => {
  const relayer = {
    info: () => ({}),
    deal: async () => {
      throw busy();
    },
    predict: async () => {
      throw new Error("wrapped", { cause: busy() });
    },
  } as unknown as Relayer;
  const app = relayApi(relayer);
  await expectBusy(await app.request("/v1/relay/quick/deal", post({ tx: "AA==" })));
  await expectBusy(await app.request("/v1/relay/quick", post({ tx: "AA==" })));
});

test("faucet: a 429 from the RPC answers 503 rpc_busy within a few seconds", async () => {
  const faucet = createFaucet({
    rpc: limitedRpc,
    faucet: await generateKeyPairSigner(),
    game: (() => {
      throw new Error("the database must not be reached");
    }) as unknown as Sql,
    amount: 1n,
    cooldownSecs: 60,
    ipMaxPerDay: 5,
    maxPerDay: 5,
    minLamports: 0n,
    log: () => {},
  });
  const started = Date.now();
  const wallet = (await generateKeyPairSigner()).address;
  await expectBusy(await faucetApi(faucet).request("/v1/faucet", post({ wallet })));
  assert.ok(Date.now() - started < 5_000);
});

test("rooms: a 429 while reading a room is a 503 rpc_busy", async () => {
  const rooms = {
    list: async () => {
      throw busy();
    },
  } as unknown as Rooms;
  await expectBusy(await roomsApi(rooms).request("/v1/rooms"));
});
