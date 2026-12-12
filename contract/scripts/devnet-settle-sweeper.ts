// Settle sweeper: reveals every Quick prediction that nobody settled, so `quick_claim_timeout`
// can never pay a prediction as right just because the reveal never came.
//
// Why: `quick_request_deal`, `quick_draw` and `quick_predict` can be sent from a player's own
// wallet, without the backend relayer. The backend only settles predictions that came through its
// API, and `quick_claim_timeout` pays a prediction as right once `Config.quick_reveal_timeout_secs`
// pass without a reveal. `quick_settle` is permissionless, so this script settles those
// predictions with the committed leaf and proof well before the timeout.
//
//   node scripts/devnet-settle-sweeper.ts [--once] [--interval <secs>]   (default interval 20 s)
//   node scripts/devnet-settle-sweeper.ts --dry-run   one pass that reads and verifies, sends nothing
//
// Every pass: getProgramAccounts for QuickDeal accounts (memcmp on the account discriminator),
// pick the cards with the predicted bit set and the settled bit clear, read each leaf + proof from
// Postgres (read-only connection), recompute the leaf hash and the root from the proof, compare it
// with the onchain CardSet root, and only then send `quick_settle`, one card per transaction. A
// proof that does not reach the root is never sent. A card the relayer settled in the meantime
// (AlreadySettled) is skipped. One JSON line per settle, skip and error, and a heartbeat per pass,
// go to stdout; nothing is ever written to the database.
//
// Env:
//   BEAGLY_RPC              RPC URL (default devnet)
//   BEAGLY_SWEEPER          fee payer key path; else BEAGLY_DEPLOYER (default ~/.config/beagly/deployer.json)
//   DATABASE_URL            Postgres with the card sets (default postgres://beagly:beagly@localhost:54329/beagly)
//   BEAGLY_DB_SCHEMA        schema (default dataset). Read only.
//   BEAGLY_RPC_INTERVAL_MS  minimum gap between RPC requests (default 150)
//
// Sending rules as devnet-init: transaction v1, compute and loaded-data limits measured by
// simulation (+10%), signed transaction simulated before it is sent, RPC spacing with 429/5xx
// retry, refuses mainnet, the key is read by path and never printed. Each settle costs one
// signature fee (5,000 lamports) and moves no SOL otherwise.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BEAGLY_ERROR__ALREADY_SETTLED,
  BEAGLY_PROGRAM_ADDRESS,
  DealStatus,
  fetchCardSet,
  fetchConfig,
  findConfigPda,
  findHouseTokenPda,
  findPoolTokenPda,
  getQuickDealDecoder,
  getQuickDealSize,
  getQuickSettleInstructionAsync,
  QUICK_DEAL_DISCRIMINATOR,
} from "@beagly/client";
import { leafHash, type Outcome, rootFromProof } from "@beagly/shared";
import {
  type Address,
  appendTransactionMessageInstructions,
  type Base58EncodedBytes,
  createSolanaRpcFromTransport,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  type Instruction,
  type KeyPairSigner,
  pipe,
  type Signature,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  setTransactionMessageLoadedAccountsDataSizeLimit,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import postgres from "postgres";
import {
  isTransient,
  json,
  loadSigner,
  MAINNET_GENESIS,
  throttledTransport,
} from "./devnet-init.ts";

export const DEFAULT_INTERVAL_SECS = 20;
const MAX_CU = 1_400_000;
const MAX_LOADED = 64 * 1024 * 1024;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hex = (b: Uint8Array | ReadonlyArray<number>) => Buffer.from(b).toString("hex");
const unhex = (s: string) => {
  if (!/^[0-9a-f]{64}$/.test(s)) throw new Error(`not a 32-byte hex value: ${s.slice(0, 80)}`);
  return new Uint8Array(Buffer.from(s, "hex"));
};
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** One JSON object per line (devnet-init's `json` pretty-prints). */
const line = (v: Record<string, unknown>) => JSON.stringify(JSON.parse(json(v)));

export interface SweeperOptions {
  rpcUrl: string;
  databaseUrl: string;
  dbSchema?: string;
  rpcIntervalMs?: number;
  /** One JSON line per event (default: stdout). */
  emit?: (line: string) => void;
}

export interface SettleRecord {
  deal: Address;
  cardIndex: number;
  setId: number;
  leaf: number;
  outcome: "RUN" | "RUG";
  side: "RUN" | "RUG";
  right: boolean;
  signature: Signature;
}

export interface PassResult {
  deals: number;
  /** Predicted, unsettled cards found at the start of the pass. */
  pending: number;
  settled: SettleRecord[];
  /** Settled by someone else (the relayer) between the read and the send. */
  skipped: { deal: Address; cardIndex: number; reason: string }[];
  errors: { deal?: Address; cardIndex?: number; error: string }[];
  /** `dryRun` only: cards whose proof checked out and that would have been settled. */
  wouldSettle: { deal: Address; cardIndex: number; setId: number; leaf: number }[];
}

interface Leaf {
  outcome: Outcome;
  metaHash: Uint8Array;
  salt: Uint8Array;
  proof: Uint8Array[];
}

/** True when `e` (a simulation error, a SolanaError chain, or its text) is AlreadySettled. */
export function isAlreadySettled(e: unknown): boolean {
  for (let cur: unknown = e; cur; cur = (cur as { cause?: unknown }).cause) {
    const code = (cur as { context?: { code?: unknown } }).context?.code;
    if (code !== undefined && Number(code) === BEAGLY_ERROR__ALREADY_SETTLED) return true;
    if (!(cur instanceof Error)) break;
  }
  const text = typeof e === "string" ? e : e instanceof Error ? e.message : json(e);
  return (
    new RegExp(`"Custom"\\s*:\\s*"?${BEAGLY_ERROR__ALREADY_SETTLED}\\b`).test(text) ||
    /AlreadySettled|custom program error: 0x178e/i.test(text)
  );
}

export function createSweeper(opts: SweeperOptions, payer: KeyPairSigner) {
  const emit = opts.emit ?? ((l: string) => console.log(l));
  const rpc = createSolanaRpcFromTransport(
    throttledTransport(opts.rpcUrl, opts.rpcIntervalMs ?? 150),
  );
  const decoder = getQuickDealDecoder();
  const discriminator = getBase58Decoder().decode(QUICK_DEAL_DISCRIMINATOR) as Base58EncodedBytes;

  let genesis: string | null = null;
  async function cluster() {
    genesis ??= await rpc.getGenesisHash().send();
    if (genesis === MAINNET_GENESIS)
      throw new Error("refusing to run: this RPC is Solana mainnet; the sweeper is for devnet");
    return genesis;
  }

  // ---- database (read only) ----

  let sqlConn: ReturnType<typeof postgres> | null = null;
  const db = () => {
    const schema = opts.dbSchema ?? "dataset";
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error(`invalid schema name: ${schema}`);
    sqlConn ??= postgres(opts.databaseUrl, {
      max: 1,
      onnotice: () => {},
      connection: {
        search_path: schema,
        application_name: "beagly-settle-sweeper",
        default_transaction_read_only: true,
      } as Record<string, string | boolean>,
    });
    return sqlConn;
  };

  /**
   * Leaves with proofs. Each leaf hash is recomputed from its fields and each proof must reach
   * `root` (the onchain CardSet root); a leaf that fails either check is reported, never returned.
   */
  async function readLeaves(setId: number, root: Uint8Array, indices: number[]) {
    const rows = await db().begin(
      "read only",
      (tx) => tx`
        SELECT leaf_index, outcome, meta_hash, salt, leaf_hash, proof FROM card_set_leaves
        WHERE set_id = ${setId} AND leaf_index IN ${tx(indices)}`,
    );
    const leaves = new Map<number, Leaf>();
    const bad = new Map<number, string>();
    for (const r of rows) {
      const i = Number(r.leaf_index);
      try {
        const outcome = Number(r.outcome) as Outcome;
        if (outcome !== 0 && outcome !== 1) throw new Error(`bad outcome ${r.outcome}`);
        const metaHash = unhex(r.meta_hash);
        const salt = unhex(r.salt);
        const h = leafHash(setId, i, outcome, metaHash, salt);
        if (hex(h) !== r.leaf_hash) throw new Error("leaf hash does not match its fields");
        const proof = (r.proof as string[]).map(unhex);
        if (hex(rootFromProof(h, i, proof)) !== hex(root))
          throw new Error("proof does not reach the onchain root");
        leaves.set(i, { outcome, metaHash, salt, proof });
      } catch (e) {
        bad.set(i, errMsg(e));
      }
    }
    for (const i of indices)
      if (!leaves.has(i) && !bad.has(i)) bad.set(i, "leaf missing in card_set_leaves");
    return { leaves, bad };
  }

  // ---- sending ----

  const draft = (
    blockhash: Parameters<typeof setTransactionMessageLifetimeUsingBlockhash>[0],
    ixs: Instruction[],
    cu: number,
    loaded: number,
  ) =>
    pipe(
      createTransactionMessage({ version: 1 }),
      (m) => setTransactionMessageFeePayerSigner(payer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
      (m) => setTransactionMessageComputeUnitLimit(cu, m),
      (m) => setTransactionMessageLoadedAccountsDataSizeLimit(loaded, m),
    );

  class SimulationError extends Error {
    readonly simErr: unknown;
    constructor(message: string, simErr: unknown) {
      super(message);
      this.simErr = simErr;
    }
  }

  async function simulate(label: string, wire: ReturnType<typeof getBase64EncodedWireTransaction>) {
    const sim = await rpc
      .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed", sigVerify: true })
      .send();
    if (sim.value.err)
      throw new SimulationError(
        `${label}: simulation failed: ${line({ err: sim.value.err })}\n${(sim.value.logs ?? []).join("\n")}`,
        sim.value.err,
      );
    return sim.value;
  }

  async function outcomeOf(
    signature: Signature,
    lastValidBlockHeight: bigint,
  ): Promise<"landed" | "expired" | { err: unknown }> {
    for (;;) {
      const { value } = await rpc.getSignatureStatuses([signature]).send();
      const s = value[0];
      if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized"))
        return s.err ? { err: s.err } : "landed";
      if ((await rpc.getBlockHeight({ commitment: "confirmed" }).send()) > lastValidBlockHeight)
        return "expired";
      await sleep(1_000);
    }
  }

  /**
   * v1 transaction: simulate with the maximum limits to measure compute and loaded data, set both
   * to the measurement + 10%, sign, simulate the signed transaction again, then send over HTTP
   * and confirm by polling. A transient failure is retried only once the first attempt expired
   * unseen, so nothing executes twice. Simulation errors are thrown as `SimulationError`.
   */
  async function send(label: string, ixs: Instruction[]): Promise<Signature> {
    await cluster();
    for (let attempt = 1; ; attempt++) {
      try {
        const { value: blockhash } = await rpc
          .getLatestBlockhash({ commitment: "confirmed" })
          .send();
        const probe = await signTransactionMessageWithSigners(
          draft(blockhash, ixs, MAX_CU, MAX_LOADED),
        );
        const measured = await simulate(label, getBase64EncodedWireTransaction(probe));
        const cu = Math.min(
          MAX_CU,
          Math.ceil(Number(measured.unitsConsumed ?? 200_000) * 1.1) + 1_000,
        );
        const loadedRaw = (measured as { loadedAccountsDataSize?: number | bigint })
          .loadedAccountsDataSize;
        const loaded =
          loadedRaw === undefined || loadedRaw === null
            ? MAX_LOADED
            : Math.min(MAX_LOADED, Math.ceil(Number(loadedRaw) * 1.1) + 4_096);
        const tx = await signTransactionMessageWithSigners(draft(blockhash, ixs, cu, loaded));
        const wire = getBase64EncodedWireTransaction(tx);
        await simulate(label, wire);
        const signature = getSignatureFromTransaction(tx);
        try {
          await rpc
            .sendTransaction(wire, { encoding: "base64", skipPreflight: true, maxRetries: 0n })
            .send();
        } catch (e) {
          if (!isTransient(e)) throw new Error(`${label}: ${errMsg(e)} (signature ${signature})`);
        }
        const o = await outcomeOf(signature, blockhash.lastValidBlockHeight);
        if (typeof o === "object")
          throw new SimulationError(
            `${label}: failed onchain: ${line({ err: o.err })} (signature ${signature})`,
            o.err,
          );
        if (o === "landed") return signature;
        if (attempt >= 5) throw new Error(`${label}: expired unseen 5 times`);
      } catch (e) {
        if (e instanceof SimulationError || !isTransient(e) || attempt >= 5) throw e;
        await sleep(2_000 * attempt);
      }
    }
  }

  // ---- the pass ----

  let shared: { config: Address; mint: Address; poolToken: Address; houseToken: Address } | null =
    null;
  async function accounts() {
    if (shared) return shared;
    const [config] = await findConfigPda();
    const cfg = (await fetchConfig(rpc, config, { commitment: "confirmed" })).data;
    const [poolToken] = await findPoolTokenPda();
    const [houseToken] = await findHouseTokenPda();
    shared = { config, mint: cfg.mint, poolToken, houseToken };
    return shared;
  }

  /**
   * One sweep over every open QuickDeal. Never throws for a single card; see `errors`.
   * `dryRun` reads and verifies everything but sends nothing.
   */
  async function pass({ dryRun = false }: { dryRun?: boolean } = {}): Promise<PassResult> {
    await cluster();
    const a = await accounts();
    const res: PassResult = {
      deals: 0,
      pending: 0,
      settled: [],
      skipped: [],
      errors: [],
      wouldSettle: [],
    };
    const raw = await rpc
      .getProgramAccounts(BEAGLY_PROGRAM_ADDRESS, {
        commitment: "confirmed",
        encoding: "base64",
        filters: [
          { dataSize: BigInt(getQuickDealSize()) },
          { memcmp: { offset: 0n, bytes: discriminator, encoding: "base58" } },
        ],
      })
      .send();
    res.deals = raw.length;

    type Pending = { deal: Address; cardIndex: number; leaf: number; side: number };
    const bySet = new Map<Address, { playerAccount: Address; items: Pending[] }[]>();
    for (const acc of raw) {
      const d = decoder.decode(Buffer.from(acc.account.data[0], "base64"));
      if (d.status !== DealStatus.Dealt) continue;
      const items: Pending[] = [];
      for (let i = 0; i < d.count; i++) {
        const bit = 1 << i;
        if (d.predictedMask & bit && !(d.settledMask & bit))
          items.push({
            deal: acc.pubkey,
            cardIndex: i,
            leaf: d.cards[i] as number,
            side: d.sides[i] as number,
          });
      }
      if (!items.length) continue;
      res.pending += items.length;
      const list = bySet.get(d.cardSet) ?? [];
      list.push({ playerAccount: d.playerAccount, items });
      bySet.set(d.cardSet, list);
    }

    for (const [cardSet, deals] of bySet) {
      let setId: number;
      let leaves: Map<number, Leaf>;
      let bad: Map<number, string>;
      try {
        const cs = (await fetchCardSet(rpc, cardSet, { commitment: "confirmed" })).data;
        setId = cs.setId;
        const indices = [...new Set(deals.flatMap((d) => d.items.map((p) => p.leaf)))];
        ({ leaves, bad } = await readLeaves(setId, Uint8Array.from(cs.merkleRoot), indices));
      } catch (e) {
        for (const d of deals)
          for (const p of d.items)
            res.errors.push({ deal: p.deal, cardIndex: p.cardIndex, error: errMsg(e) });
        continue;
      }
      for (const d of deals)
        for (const p of d.items) {
          const leaf = leaves.get(p.leaf);
          if (!leaf) {
            res.errors.push({
              deal: p.deal,
              cardIndex: p.cardIndex,
              error: `set ${setId} leaf ${p.leaf}: ${bad.get(p.leaf) ?? "unknown"}; not settled`,
            });
            continue;
          }
          if (dryRun) {
            const w = { deal: p.deal, cardIndex: p.cardIndex, setId, leaf: p.leaf };
            res.wouldSettle.push(w);
            emit(line({ type: "would-settle", ts: new Date().toISOString(), ...w }));
            continue;
          }
          try {
            const signature = await send(`quick_settle ${p.deal} card ${p.cardIndex}`, [
              await getQuickSettleInstructionAsync({
                playerAccount: d.playerAccount,
                quickDeal: p.deal,
                cardSet,
                mint: a.mint,
                poolToken: a.poolToken,
                houseToken: a.houseToken,
                cardIndex: p.cardIndex,
                outcome: leaf.outcome,
                metaHash: leaf.metaHash,
                salt: leaf.salt,
                proof: leaf.proof,
              }),
            ]);
            const rec: SettleRecord = {
              deal: p.deal,
              cardIndex: p.cardIndex,
              setId,
              leaf: p.leaf,
              outcome: leaf.outcome === 1 ? "RUG" : "RUN",
              side: p.side === 1 ? "RUG" : "RUN",
              right: p.side === leaf.outcome,
              signature,
            };
            res.settled.push(rec);
            emit(line({ type: "settle", ts: new Date().toISOString(), ...rec }));
          } catch (e) {
            const simErr = e instanceof SimulationError ? e.simErr : e;
            if (isAlreadySettled(simErr) || isAlreadySettled(e)) {
              const s = { deal: p.deal, cardIndex: p.cardIndex, reason: "already settled" };
              res.skipped.push(s);
              emit(line({ type: "skip", ts: new Date().toISOString(), ...s }));
            } else {
              const err = { deal: p.deal, cardIndex: p.cardIndex, error: errMsg(e) };
              res.errors.push(err);
            }
          }
        }
    }
    for (const err of res.errors)
      emit(line({ type: "error", ts: new Date().toISOString(), ...err }));
    emit(
      line({
        type: "heartbeat",
        ts: new Date().toISOString(),
        ...(dryRun ? { dryRun: true, wouldSettle: res.wouldSettle.length } : {}),
        deals: res.deals,
        pending: res.pending,
        settled: res.settled.length,
        skipped: res.skipped.length,
        errors: res.errors.length,
      }),
    );
    return res;
  }

  return {
    rpc,
    cluster,
    pass,
    async close() {
      const c = sqlConn;
      sqlConn = null;
      if (c) await c.end();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// CLI

async function cli(argv: string[]) {
  const dryRun = argv.includes("--dry-run");
  const once = argv.includes("--once") || dryRun;
  const iv = argv.indexOf("--interval");
  const intervalArg = iv >= 0 ? argv[iv + 1] : undefined;
  if (iv >= 0 && !(intervalArg && /^\d+$/.test(intervalArg) && Number(intervalArg) >= 1))
    throw new Error("--interval takes a whole number of seconds >= 1");
  const intervalSecs = intervalArg ? Number(intervalArg) : DEFAULT_INTERVAL_SECS;
  const env = process.env;
  const rpcUrl = env.BEAGLY_RPC ?? "https://api.devnet.solana.com";
  const payer = await loadSigner(
    env.BEAGLY_SWEEPER ?? env.BEAGLY_DEPLOYER ?? "~/.config/beagly/deployer.json",
  );
  const rpcIntervalMs = env.BEAGLY_RPC_INTERVAL_MS;
  if (rpcIntervalMs !== undefined && !/^\d+$/.test(rpcIntervalMs))
    throw new Error("BEAGLY_RPC_INTERVAL_MS must be a non-negative integer");
  const sweeper = createSweeper(
    {
      rpcUrl,
      databaseUrl: env.DATABASE_URL ?? "postgres://beagly:beagly@localhost:54329/beagly",
      dbSchema: env.BEAGLY_DB_SCHEMA,
      rpcIntervalMs: rpcIntervalMs === undefined ? undefined : Number(rpcIntervalMs),
    },
    payer,
  );
  const genesisHash = await sweeper.cluster();
  const balance = (await sweeper.rpc.getBalance(payer.address, { commitment: "confirmed" }).send())
    .value;
  console.log(
    line({
      type: "start",
      ts: new Date().toISOString(),
      rpc: rpcUrl,
      genesisHash,
      program: BEAGLY_PROGRAM_ADDRESS,
      payer: payer.address,
      payerLamports: balance,
      once,
      dryRun,
      intervalSecs,
    }),
  );
  let stop = false;
  const onSignal = () => {
    stop = true;
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  let failed = false;
  try {
    for (;;) {
      try {
        const r = await sweeper.pass({ dryRun });
        failed = r.errors.length > 0;
      } catch (e) {
        failed = true;
        console.log(line({ type: "error", ts: new Date().toISOString(), error: errMsg(e) }));
      }
      if (once || stop) break;
      for (let waited = 0; waited < intervalSecs * 1000 && !stop; waited += 250) await sleep(250);
      if (stop) break;
    }
  } finally {
    await sweeper.close();
  }
  return failed;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const failed = await cli(process.argv.slice(2));
    const single = process.argv.includes("--once") || process.argv.includes("--dry-run");
    process.exit(failed && single ? 1 : 0);
  } catch (e) {
    console.error(`\nFAILED: ${errMsg(e)}`);
    process.exit(1);
  }
}
