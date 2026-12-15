import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BEAGLY_PROGRAM_ADDRESS,
  findPlayerAccountPda,
  getPlayerAccountEncoder,
  getSetSessionInstructionAsync,
  getWithdrawInstructionAsync,
} from "@beagly/client";
import {
  type Address,
  appendTransactionMessageInstructions,
  type Blockhash,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  type Instruction,
  type KeyPairSigner,
  partiallySignTransactionMessageWithSigners,
  pipe,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Transaction,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import type { Sql } from "../data/db.ts";
import {
  createSessionRelay,
  DEFAULT_SESSION_LIMITS,
  readSessionTx,
  type SessionLimits,
} from "./session.ts";
import { decodeRelayTx, RelayError } from "./validate.ts";

const NOW = 1_900_000_000;
const DAY = 86_400;
const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash;
const OTHER = "ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk" as Address;

interface Row {
  wallet: string;
  ip: string;
  signature: string;
  status: string;
  created_at: number;
}

/** The game schema as an in-memory table; counts follow the real query's rules. */
function fakeGame(rows: Row[] = []) {
  const run = async (strings: TemplateStringsArray, ...v: unknown[]) => {
    const q = strings.join("?");
    if (q.includes("pg_advisory_xact_lock")) return [];
    if (q.includes("count(*)")) {
      const [wallet, ip, dayStart] = v as [string, string, number];
      const live = rows.filter((r) => r.status !== "rejected" && r.created_at >= dayStart);
      return [
        {
          wallet: live.filter((r) => r.wallet === wallet).length,
          ip: live.filter((r) => r.ip === ip).length,
          day: live.length,
        },
      ];
    }
    if (q.includes("INSERT INTO sponsored_sessions")) {
      const [wallet, ip, signature, created_at] = v as [string, string, string, number];
      if (rows.some((r) => r.signature === signature)) return [];
      rows.push({ wallet, ip, signature, status: "pending", created_at });
      return [{ id: rows.length }];
    }
    if (q.includes("UPDATE sponsored_sessions")) {
      const [status, signature] = v as [string, string];
      for (const r of rows) if (r.signature === signature) r.status = status;
      return [];
    }
    throw new Error(`unexpected query: ${q}`);
  };
  const game = Object.assign(run, { begin: (f: (sql: typeof run) => unknown) => f(run) });
  return { game: game as unknown as Sql, rows };
}

/** getAccountInfo answering one PlayerAccount (or none). */
function fakeRpc(account: { address: Address; owner: Address; program?: Address } | null) {
  return {
    getAccountInfo: (addr: Address) => ({
      send: async () => {
        if (!account || addr !== account.address) return { context: { slot: 1n }, value: null };
        const data = getPlayerAccountEncoder().encode({
          version: 1,
          owner: account.owner,
          balance: 10_000_000n,
          sessionKey: OTHER,
          sessionExpiry: 0n,
          sessionLimit: 0n,
          sessionSpent: 0n,
          quickDay: 0n,
          quickDayStaked: 0n,
          dealSeq: 0n,
          openDeals: 0,
          openRooms: 0,
          rentPayer: account.owner,
          bump: 255,
          reserved: new Uint8Array(64),
        });
        return {
          context: { slot: 1n },
          value: {
            data: [Buffer.from(data).toString("base64"), "base64"],
            executable: false,
            lamports: 1_000_000n,
            owner: account.program ?? BEAGLY_PROGRAM_ADDRESS,
            space: BigInt(data.length),
            rentEpoch: 0n,
          },
        };
      },
    }),
  } as unknown as Rpc<SolanaRpcApi>;
}

async function wire(ixs: Instruction[], relayer: KeyPairSigner, signRelayer = false) {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) =>
      setTransactionMessageFeePayerSigner(
        signRelayer ? relayer : createNoopSigner(relayer.address),
        m,
      ),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: BLOCKHASH, lastValidBlockHeight: 100n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = signRelayer
    ? await signTransactionMessageWithSigners(message)
    : await partiallySignTransactionMessageWithSigners(message);
  return getBase64EncodedWireTransaction(tx);
}

async function setup(
  o: {
    rows?: Row[];
    limits?: Partial<SessionLimits>;
    account?: "missing" | "foreign";
    cosign?: () => Promise<Signature>;
  } = {},
) {
  const relayer = await generateKeyPairSigner();
  const owner = await generateKeyPairSigner();
  const session = await generateKeyPairSigner();
  const [playerAccount] = await findPlayerAccountPda({ owner: owner.address });
  const { game, rows } = fakeGame(o.rows);
  const sent: Transaction[] = [];
  const relay = createSessionRelay({
    rpc: fakeRpc(
      o.account === "missing"
        ? null
        : {
            address: playerAccount,
            owner: owner.address,
            program: o.account === "foreign" ? OTHER : undefined,
          },
    ),
    relayer,
    game,
    limits: { ...DEFAULT_SESSION_LIMITS, ...o.limits },
    now: () => NOW,
    log: () => {},
    decode: (w) =>
      decodeRelayTx(w, relayer.address, {
        programId: BEAGLY_PROGRAM_ADDRESS,
        maxPriorityLamports: 10_000n,
        maxComputeUnits: 400_000,
      }),
    cosign:
      o.cosign ??
      (async (tx) => {
        sent.push(tx);
        return "sig" as Signature;
      }),
  });
  const ix = (a: { sessionKey?: Address; expiry?: bigint; signer?: KeyPairSigner } = {}) =>
    getSetSessionInstructionAsync({
      owner: a.signer ?? owner,
      sessionKey: a.sessionKey ?? session.address,
      expiry: a.expiry ?? BigInt(NOW + DAY),
      limit: 5_000_000n,
    });
  return { relay, relayer, owner, session, playerAccount, rows, sent, ix };
}

async function refused(p: Promise<unknown>, status: number, code: string) {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof RelayError, String(e));
    assert.equal(e.code, code);
    assert.equal(e.status, status);
    return true;
  });
}

test("a set_session signed by the owner is relayed and recorded as confirmed", async () => {
  const s = await setup();
  const res = await s.relay.session(await wire([await s.ix()], s.relayer), "203.0.113.1");
  assert.equal(res.playerAccount, s.playerAccount);
  assert.equal(res.expiry, NOW + DAY);
  assert.equal(s.sent.length, 1);
  assert.deepEqual(
    s.rows.map((r) => [r.wallet, r.ip, r.status, r.signature]),
    [[s.owner.address, "203.0.113.1", "confirmed", res.signature]],
  );
});

test("reads owner, session key, expiry and limit from set_session alone", async () => {
  const s = await setup();
  const r = readSessionTx([await s.ix()]);
  assert.deepEqual(r, {
    owner: s.owner.address,
    sessionKey: s.session.address,
    expiry: BigInt(NOW + DAY),
    limit: 5_000_000n,
  });
  const ix = await s.ix();
  assert.throws(() => readSessionTx([ix, ix]), RelayError);
  assert.throws(() => readSessionTx([]), RelayError);
  const long = { ...ix, data: new Uint8Array([...(ix.data ?? []), 0]) };
  assert.throws(() => readSessionTx([long]), RelayError);
});

test("refuses a smuggled instruction next to set_session", async () => {
  const s = await setup();
  const steal = getTransferSolInstruction({
    source: createNoopSigner(s.relayer.address),
    destination: s.owner.address,
    amount: 1_000_000n,
  });
  await refused(
    s.relay.session(await wire([await s.ix(), steal], s.relayer), "ip"),
    403,
    "foreign_program",
  );
  const withdraw = await getWithdrawInstructionAsync({
    owner: s.owner,
    mint: OTHER,
    destination: OTHER,
    poolToken: OTHER,
    amount: 1n,
  });
  await refused(
    s.relay.session(await wire([await s.ix(), withdraw], s.relayer), "ip"),
    403,
    "unexpected_instruction",
  );
  await refused(
    s.relay.session(await wire([await s.ix(), await s.ix()], s.relayer), "ip"),
    403,
    "unexpected_instruction",
  );
  assert.equal(s.sent.length, 0);
});

test("refuses the relayer or the owner as session key", async () => {
  const s = await setup();
  await refused(
    s.relay.session(await wire([await s.ix({ sessionKey: s.relayer.address })], s.relayer), "ip"),
    403,
    "unexpected_instruction",
  );
  await refused(
    s.relay.session(await wire([await s.ix({ sessionKey: s.owner.address })], s.relayer), "ip"),
    403,
    "bad_session",
  );
  assert.equal(s.sent.length, 0);
});

test("refuses an expiry under 60 s or over 7 days from now", async () => {
  const s = await setup();
  for (const expiry of [BigInt(NOW + 59), BigInt(NOW - 1), BigInt(NOW + 7 * DAY + 1)])
    await refused(
      s.relay.session(await wire([await s.ix({ expiry })], s.relayer), "ip"),
      403,
      "bad_session",
    );
  await s.relay.session(
    await wire([await s.ix({ expiry: BigInt(NOW + 7 * DAY) })], s.relayer),
    "ip",
  );
  assert.equal(s.sent.length, 1);
});

test("refuses a wallet without a Beagly PlayerAccount", async () => {
  const missing = await setup({ account: "missing" });
  await refused(
    missing.relay.session(await wire([await missing.ix()], missing.relayer), "ip"),
    404,
    "no_account",
  );
  const foreign = await setup({ account: "foreign" });
  await refused(
    foreign.relay.session(await wire([await foreign.ix()], foreign.relayer), "ip"),
    403,
    "not_your_account",
  );
  assert.equal(missing.rows.length + foreign.rows.length, 0);
});

test("refuses a tx whose relayer signature slot is filled or whose fee payer is not the relayer", async () => {
  const s = await setup();
  await refused(s.relay.session(await wire([await s.ix()], s.relayer, true), "ip"), 400, "bad_tx");
  const other = await generateKeyPairSigner();
  await refused(s.relay.session(await wire([await s.ix()], other), "ip"), 403, "wrong_fee_payer");
  assert.equal(s.sent.length, 0);
});

const row = (wallet: string, ip: string, at = NOW, status = "confirmed"): Row => ({
  wallet,
  ip,
  status,
  signature: `${wallet}-${ip}-${Math.random()}`,
  created_at: at,
});

test("the wallet limit counts this UTC day only and ignores rejected rows", async () => {
  const s = await setup({ limits: { sessionWalletMaxPerDay: 2 } });
  const w = s.owner.address;
  const yesterday = NOW - (NOW % DAY) - 1;
  s.rows.push(row(w, "a", yesterday), row(w, "a", yesterday), row(w, "b", NOW, "rejected"));
  s.rows.push(row(w, "c"));
  await s.relay.session(await wire([await s.ix()], s.relayer), "d");
  await refused(s.relay.session(await wire([await s.ix()], s.relayer), "e"), 429, "wallet_limit");
});

test("the IP limit and the global daily cap", async () => {
  const ip = await setup({ limits: { sessionIpMaxPerDay: 2 } });
  ip.rows.push(row(OTHER, "1.2.3.4"), row(OTHER, "1.2.3.4"));
  await refused(
    ip.relay.session(await wire([await ip.ix()], ip.relayer), "1.2.3.4"),
    429,
    "ip_limit",
  );
  await ip.relay.session(await wire([await ip.ix()], ip.relayer), "5.6.7.8");

  const cap = await setup({ limits: { sessionMaxPerDay: 3 } });
  cap.rows.push(row(OTHER, "x"), row(OTHER, "y"), row(OTHER, "z"));
  await refused(
    cap.relay.session(await wire([await cap.ix()], cap.relayer), "w"),
    429,
    "daily_cap",
  );
});

test("the same tx sent twice is relayed once", async () => {
  const s = await setup();
  const w = await wire([await s.ix()], s.relayer);
  await s.relay.session(w, "ip");
  await refused(s.relay.session(w, "ip"), 409, "in_flight");
  assert.equal(s.sent.length, 1);
});

test("a simulation refusal is recorded as rejected and does not count", async () => {
  const s = await setup({
    limits: { sessionWalletMaxPerDay: 1 },
    cosign: () =>
      Promise.reject(new RelayError(422, "simulation_failed", "InvalidSession", "unsent")),
  });
  await refused(
    s.relay.session(await wire([await s.ix()], s.relayer), "ip"),
    422,
    "simulation_failed",
  );
  assert.deepEqual(
    s.rows.map((r) => r.status),
    ["rejected"],
  );
});
