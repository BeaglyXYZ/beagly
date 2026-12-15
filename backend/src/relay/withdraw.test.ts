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
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Transaction,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import {
  AccountState,
  findAssociatedTokenPda,
  getTokenEncoder,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import type { Sql } from "../data/db.ts";
import { decodeRelayTx, RelayError } from "./validate.ts";
import {
  createWithdrawRelay,
  DEFAULT_WITHDRAW_LIMITS,
  readWithdrawTx,
  type WithdrawLimits,
} from "./withdraw.ts";

const NOW = 1_900_000_000;
const DAY = 86_400;
const BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N" as Blockhash;
const OTHER = "ErfKDmaxbSCZZ6RxHLo9uxZMDhGGeP3RVgg8K1SfPpZk" as Address;
const MINT = "EhpU2P7cSrHTDR168cbJeW2bsL4AdjR3NetjF8K1Xs1E" as Address;
const POOL = "CHmES9dsJr868ZGnBjKzCndG8E5YXrLfSkePSYKVyqUk" as Address;
const BALANCE = 10_000_000n;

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
    if (q.includes("INSERT INTO sponsored_withdrawals")) {
      const [wallet, ip, signature, created_at] = v as [string, string, string, number];
      if (rows.some((r) => r.signature === signature)) return [];
      rows.push({ wallet, ip, signature, status: "pending", created_at });
      return [{ id: rows.length }];
    }
    if (q.includes("UPDATE sponsored_withdrawals")) {
      const [status, signature] = v as [string, string];
      for (const r of rows) if (r.signature === signature) r.status = status;
      return [];
    }
    throw new Error(`unexpected query: ${q}`);
  };
  const game = Object.assign(run, { begin: (f: (sql: typeof run) => unknown) => f(run) });
  return { game: game as unknown as Sql, rows };
}

const info = (data: Uint8Array, owner: Address) => ({
  context: { slot: 1n },
  value: {
    data: [Buffer.from(data).toString("base64"), "base64"],
    executable: false,
    lamports: 1_000_000n,
    owner,
    space: BigInt(data.length),
    rentEpoch: 0n,
  },
});

/** getAccountInfo answering a PlayerAccount and the owner's tUSDC ATA, each optional. */
function fakeRpc(o: {
  player?: { address: Address; owner: Address; program?: Address };
  ata?: { address: Address; owner: Address; mint?: Address };
}) {
  return {
    getAccountInfo: (addr: Address) => ({
      send: async () => {
        if (o.player && addr === o.player.address)
          return info(
            getPlayerAccountEncoder().encode({
              version: 1,
              owner: o.player.owner,
              balance: BALANCE,
              sessionKey: OTHER,
              sessionExpiry: 0n,
              sessionLimit: 0n,
              sessionSpent: 0n,
              quickDay: 0n,
              quickDayStaked: 0n,
              dealSeq: 0n,
              openDeals: 0,
              openRooms: 0,
              rentPayer: o.player.owner,
              bump: 255,
              reserved: new Uint8Array(64),
            }) as Uint8Array,
            o.player.program ?? BEAGLY_PROGRAM_ADDRESS,
          );
        if (o.ata && addr === o.ata.address)
          return info(
            getTokenEncoder().encode({
              mint: o.ata.mint ?? MINT,
              owner: o.ata.owner,
              amount: 0n,
              delegate: null,
              state: AccountState.Initialized,
              isNative: null,
              delegatedAmount: 0n,
              closeAuthority: null,
            }) as Uint8Array,
            TOKEN_PROGRAM_ADDRESS,
          );
        return { context: { slot: 1n }, value: null };
      },
    }),
  } as unknown as Rpc<SolanaRpcApi>;
}

async function wire(
  ixs: Instruction[],
  relayer: KeyPairSigner,
  o: { signRelayer?: boolean; priority?: bigint } = {},
) {
  const cuLimit = 200_000;
  const base = pipe(
    createTransactionMessage({ version: 0 }),
    (m) =>
      setTransactionMessageFeePayerSigner(
        o.signRelayer ? relayer : createNoopSigner(relayer.address),
        m,
      ),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: BLOCKHASH, lastValidBlockHeight: 100n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const message =
    o.priority === undefined
      ? base
      : pipe(
          base,
          (m) => setTransactionMessageComputeUnitLimit(cuLimit, m),
          (m) =>
            setTransactionMessageComputeUnitPrice(
              ((o.priority as bigint) * 1_000_000n) / BigInt(cuLimit),
              m,
            ),
        );
  const tx = o.signRelayer
    ? await signTransactionMessageWithSigners(message)
    : await partiallySignTransactionMessageWithSigners(message);
  return getBase64EncodedWireTransaction(tx);
}

async function setup(
  o: {
    rows?: Row[];
    limits?: Partial<WithdrawLimits>;
    player?: "missing" | "foreign";
    ata?: "missing" | "foreign_mint";
    cosign?: () => Promise<Signature>;
  } = {},
) {
  const relayer = await generateKeyPairSigner();
  const owner = await generateKeyPairSigner();
  const session = await generateKeyPairSigner();
  const [playerAccount] = await findPlayerAccountPda({ owner: owner.address });
  const [ownerToken] = await findAssociatedTokenPda({
    owner: owner.address,
    mint: MINT,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const { game, rows } = fakeGame(o.rows);
  const sent: Transaction[] = [];
  const relay = createWithdrawRelay({
    rpc: fakeRpc({
      player:
        o.player === "missing"
          ? undefined
          : {
              address: playerAccount,
              owner: owner.address,
              program: o.player === "foreign" ? OTHER : undefined,
            },
      ata:
        o.ata === "missing"
          ? undefined
          : {
              address: ownerToken,
              owner: owner.address,
              mint: o.ata === "foreign_mint" ? OTHER : undefined,
            },
    }),
    relayer,
    game,
    limits: { ...DEFAULT_WITHDRAW_LIMITS, ...o.limits },
    now: () => NOW,
    log: () => {},
    config: async () => ({ mint: MINT, poolToken: POOL }),
    decode: (w) =>
      decodeRelayTx(w, relayer.address, {
        programId: BEAGLY_PROGRAM_ADDRESS,
        maxPriorityLamports: 200_000n,
        maxComputeUnits: 400_000,
      }),
    cosign:
      o.cosign ??
      (async (tx) => {
        sent.push(tx);
        return "sig" as Signature;
      }),
  });
  const ix = (
    a: {
      signer?: KeyPairSigner;
      destination?: Address;
      mint?: Address;
      poolToken?: Address;
      amount?: bigint;
    } = {},
  ) =>
    getWithdrawInstructionAsync({
      owner: a.signer ?? owner,
      mint: a.mint ?? MINT,
      destination: a.destination ?? ownerToken,
      poolToken: a.poolToken ?? POOL,
      amount: a.amount ?? 4_000_000n,
    });
  return { relay, relayer, owner, session, playerAccount, ownerToken, rows, sent, ix };
}

async function refused(p: Promise<unknown>, status: number, code: string) {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof RelayError, String(e));
    assert.equal(e.code, code);
    assert.equal(e.status, status);
    return true;
  });
}

test("a withdraw to the owner's tUSDC account, signed by the owner, is relayed and recorded", async () => {
  const s = await setup();
  const res = await s.relay.withdraw(await wire([await s.ix()], s.relayer), "203.0.113.1");
  assert.equal(res.playerAccount, s.playerAccount);
  assert.equal(res.destination, s.ownerToken);
  assert.equal(res.amount, "4000000");
  assert.equal(s.sent.length, 1);
  assert.deepEqual(
    s.rows.map((r) => [r.wallet, r.ip, r.status, r.signature]),
    [[s.owner.address, "203.0.113.1", "confirmed", res.signature]],
  );
});

test("reads owner, destination and amount from withdraw alone", async () => {
  const s = await setup();
  assert.deepEqual(readWithdrawTx([await s.ix()]), {
    owner: s.owner.address,
    destination: s.ownerToken,
    amount: 4_000_000n,
  });
  const ix = await s.ix();
  assert.throws(() => readWithdrawTx([ix, ix]), RelayError);
  assert.throws(() => readWithdrawTx([]), RelayError);
  const long = { ...ix, data: new Uint8Array([...(ix.data ?? []), 0]) };
  assert.throws(() => readWithdrawTx([long]), RelayError);
});

test("Solflare's 30_000 lamport priority fee is accepted, above the cap is refused", async () => {
  const s = await setup();
  await s.relay.withdraw(await wire([await s.ix()], s.relayer, { priority: 30_000n }), "ip");
  assert.equal(s.sent.length, 1);
  await refused(
    s.relay.withdraw(await wire([await s.ix()], s.relayer, { priority: 200_001n }), "ip"),
    403,
    "priority_fee",
  );
  assert.equal(s.sent.length, 1);
});

test("refuses a destination that is not the owner's own tUSDC account", async () => {
  const s = await setup();
  const [thiefAta] = await findAssociatedTokenPda({
    owner: OTHER,
    mint: MINT,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  for (const destination of [thiefAta, OTHER, s.playerAccount])
    await refused(
      s.relay.withdraw(await wire([await s.ix({ destination })], s.relayer), "ip"),
      403,
      "bad_destination",
    );
  assert.equal(s.sent.length + s.rows.length, 0);
});

test("refuses a foreign mint or pool account", async () => {
  const s = await setup();
  const [otherMintAta] = await findAssociatedTokenPda({
    owner: s.owner.address,
    mint: OTHER,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  await refused(
    s.relay.withdraw(
      await wire([await s.ix({ mint: OTHER, destination: otherMintAta })], s.relayer),
      "ip",
    ),
    403,
    "bad_destination",
  );
  await refused(
    s.relay.withdraw(await wire([await s.ix({ poolToken: OTHER })], s.relayer), "ip"),
    403,
    "unexpected_instruction",
  );
  assert.equal(s.sent.length, 0);
});

test("refuses a withdraw signed only by the session key", async () => {
  const s = await setup();
  // The session key poses as owner: then the destination is not the real owner's ATA either way,
  // and the PlayerAccount of the session key does not exist.
  const [sessionAta] = await findAssociatedTokenPda({
    owner: s.session.address,
    mint: MINT,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  await refused(
    s.relay.withdraw(
      await wire([await s.ix({ signer: s.session, destination: sessionAta })], s.relayer),
      "ip",
    ),
    404,
    "no_account",
  );
  // The real owner named but not signing (only the session key holds a key): no owner signature.
  const unsigned = await s.ix({
    signer: createNoopSigner(s.owner.address) as unknown as KeyPairSigner,
  });
  await refused(s.relay.withdraw(await wire([unsigned], s.relayer), "ip"), 403, "bad_signature");
  assert.equal(s.sent.length + s.rows.length, 0);
});

test("refuses a smuggled instruction next to withdraw", async () => {
  const s = await setup();
  const steal = getTransferSolInstruction({
    source: createNoopSigner(s.relayer.address),
    destination: s.owner.address,
    amount: 1_000_000n,
  });
  await refused(
    s.relay.withdraw(await wire([await s.ix(), steal], s.relayer), "ip"),
    403,
    "foreign_program",
  );
  const setSession = await getSetSessionInstructionAsync({
    owner: s.owner,
    sessionKey: s.session.address,
    expiry: BigInt(NOW + DAY),
    limit: 1n,
  });
  await refused(
    s.relay.withdraw(await wire([await s.ix(), setSession], s.relayer), "ip"),
    403,
    "unexpected_instruction",
  );
  await refused(
    s.relay.withdraw(await wire([await s.ix(), await s.ix()], s.relayer), "ip"),
    403,
    "unexpected_instruction",
  );
  assert.equal(s.sent.length, 0);
});

test("refuses the relayer as owner", async () => {
  const s = await setup();
  const [relayerAta] = await findAssociatedTokenPda({
    owner: s.relayer.address,
    mint: MINT,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  await refused(
    s.relay.withdraw(
      await wire(
        [
          await s.ix({
            signer: createNoopSigner(s.relayer.address) as unknown as KeyPairSigner,
            destination: relayerAta,
          }),
        ],
        s.relayer,
      ),
      "ip",
    ),
    403,
    "unexpected_instruction",
  );
  assert.equal(s.sent.length, 0);
});

test("refuses a tx whose relayer signature slot is filled or whose fee payer is not the relayer", async () => {
  const s = await setup();
  await refused(
    s.relay.withdraw(await wire([await s.ix()], s.relayer, { signRelayer: true }), "ip"),
    400,
    "bad_tx",
  );
  const other = await generateKeyPairSigner();
  await refused(s.relay.withdraw(await wire([await s.ix()], other), "ip"), 403, "wrong_fee_payer");
  assert.equal(s.sent.length, 0);
});

test("refuses a wallet without a Beagly PlayerAccount", async () => {
  const missing = await setup({ player: "missing" });
  await refused(
    missing.relay.withdraw(await wire([await missing.ix()], missing.relayer), "ip"),
    404,
    "no_account",
  );
  const foreign = await setup({ player: "foreign" });
  await refused(
    foreign.relay.withdraw(await wire([await foreign.ix()], foreign.relayer), "ip"),
    403,
    "not_your_account",
  );
  assert.equal(missing.rows.length + foreign.rows.length, 0);
});

test("refuses when the owner's tUSDC account does not exist; ATA creation is not sponsored", async () => {
  const s = await setup({ ata: "missing" });
  await refused(
    s.relay.withdraw(await wire([await s.ix()], s.relayer), "ip"),
    409,
    "no_token_account",
  );
  assert.equal(s.sent.length + s.rows.length, 0);
});

test("refuses a zero amount or more than the balance before any fee", async () => {
  const s = await setup();
  for (const amount of [0n, BALANCE + 1n])
    await refused(
      s.relay.withdraw(await wire([await s.ix({ amount })], s.relayer), "ip"),
      403,
      "bad_amount",
    );
  await s.relay.withdraw(await wire([await s.ix({ amount: BALANCE })], s.relayer), "ip");
  assert.equal(s.sent.length, 1);
});

const row = (wallet: string, ip: string, at = NOW, status = "confirmed"): Row => ({
  wallet,
  ip,
  status,
  signature: `${wallet}-${ip}-${Math.random()}`,
  created_at: at,
});

test("the wallet limit counts this UTC day only and ignores rejected rows", async () => {
  const s = await setup({ limits: { withdrawWalletMaxPerDay: 2 } });
  const w = s.owner.address;
  const yesterday = NOW - (NOW % DAY) - 1;
  s.rows.push(row(w, "a", yesterday), row(w, "a", yesterday), row(w, "b", NOW, "rejected"));
  s.rows.push(row(w, "c"));
  await s.relay.withdraw(await wire([await s.ix()], s.relayer), "d");
  await refused(s.relay.withdraw(await wire([await s.ix()], s.relayer), "e"), 429, "wallet_limit");
});

test("the IP limit and the global daily cap", async () => {
  const ip = await setup({ limits: { withdrawIpMaxPerDay: 2 } });
  ip.rows.push(row(OTHER, "1.2.3.4"), row(OTHER, "1.2.3.4"));
  await refused(
    ip.relay.withdraw(await wire([await ip.ix()], ip.relayer), "1.2.3.4"),
    429,
    "ip_limit",
  );
  await ip.relay.withdraw(await wire([await ip.ix()], ip.relayer), "5.6.7.8");

  const cap = await setup({ limits: { withdrawMaxPerDay: 3 } });
  cap.rows.push(row(OTHER, "x"), row(OTHER, "y"), row(OTHER, "z"));
  await refused(
    cap.relay.withdraw(await wire([await cap.ix()], cap.relayer), "w"),
    429,
    "daily_cap",
  );
});

test("the defaults are 3 per wallet, 10 per IP and 1000 per UTC day", () => {
  assert.deepEqual(DEFAULT_WITHDRAW_LIMITS, {
    withdrawWalletMaxPerDay: 3,
    withdrawIpMaxPerDay: 10,
    withdrawMaxPerDay: 1000,
  });
});

test("the same tx sent twice is relayed once", async () => {
  const s = await setup();
  const w = await wire([await s.ix()], s.relayer);
  await s.relay.withdraw(w, "ip");
  await refused(s.relay.withdraw(w, "ip"), 409, "in_flight");
  assert.equal(s.sent.length, 1);
});

test("a simulation refusal is recorded as rejected and does not count", async () => {
  const s = await setup({
    limits: { withdrawWalletMaxPerDay: 1 },
    cosign: () =>
      Promise.reject(new RelayError(422, "simulation_failed", "InsufficientBalance", "unsent")),
  });
  await refused(
    s.relay.withdraw(await wire([await s.ix()], s.relayer), "ip"),
    422,
    "simulation_failed",
  );
  assert.deepEqual(
    s.rows.map((r) => r.status),
    ["rejected"],
  );
});
