// Devnet smoke test of the deployed Beagly program: one Quick game and one Battle Royale room,
// end to end, played by fresh throwaway players on the real published card sets. The leaves and
// proofs come from Postgres (read only); the program verifies every reveal against its onchain root.
//
//   node scripts/devnet-smoke.ts quick|royale|all [--dry-run]
//
// Quick:  faucet mints tUSDC to a new wallet; deposit + session key (one tx); quick_request_deal(3);
//         wait for the seed slot; quick_draw; quick_predict + quick_settle in one tx signed by the
//         session key for cards 0 (right) and 1 (wrong); card 2 is skipped; close_quick_deal;
//         withdraw + close_player_account by the owner; burn the test tUSDC and close the wallet's
//         token account. Balances are checked against `quickPayout`, the CardSet `used` bitmap
//         against the drawn cards.
// Royale: N new players (default 3) deposit the entry; the admin schedules a public room with the
//         current RoyaleSettings; everyone joins; start; each round: draw, sealed commits, reveals,
//         settle. Player 0 is always right and the others drop out one per round, so the room ends
//         after N-1 rounds (all picks sealed and revealed early, no window has to run out). Claims,
//         close_room, withdraw + close for every player; the pot is checked against game-modes.md §2.
//
// The relayer pays every fee and the rent of player accounts, deals and token accounts (as in
// production; the players hold no SOL). The faucet key signs the tUSDC mints, the authority key
// schedules the room (and pays its rent, returned by close_room). All rent is reclaimed when a run
// completes. Progress goes to stderr; the JSON summary (every signature, CU, account, balance and
// check) goes to stdout, also when a step fails (with `error` set), so a half-done run can be
// cleaned up by hand.
//
// Env:
//   BEAGLY_RPC          RPC URL (default devnet); BEAGLY_WS defaults to the RPC URL with ws(s)://
//   BEAGLY_RELAYER      fee payer of player transactions (default ~/.config/beagly/relayer.json)
//   BEAGLY_AUTHORITY    an admin; schedules the room (default ~/.config/beagly/authority.json)
//   BEAGLY_FAUCET       tUSDC mint authority (default ~/.config/beagly/faucet.json)
//   DATABASE_URL        Postgres with the card sets; BEAGLY_DB_SCHEMA (default dataset). Read only.
//   BEAGLY_QUICK_SET    Quick card set id (default 3); BEAGLY_ROYALE_SET Royale set id (default 2)
//   BEAGLY_ROYALE_PLAYERS  2..16 (default 3); BEAGLY_ROYALE_ENTRY tUSDC (default: the smallest allowed)
//   BEAGLY_ROYALE_LEAD_SECS  seconds between scheduling and the room start (default 30)
//   BEAGLY_RPC_INTERVAL_MS  minimum gap between RPC requests (default 150)
//
// Spends devnet SOL (fees only once rent is reclaimed). Run it only with Axel's approval. Refuses
// mainnet. Keys are read by path and never printed; the throwaway player keys live in memory only.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CardSetKind,
  createSessionKey,
  DealStatus,
  fetchCardSet,
  fetchConfig,
  fetchHouseVault,
  fetchMaybeRoom,
  fetchPlayerAccount,
  fetchQuickDeal,
  fetchRoom,
  fetchRoyaleSettings,
  findCardSetPda,
  findConfigPda,
  findHousePda,
  findHouseTokenPda,
  findPlayerAccountPda,
  findPoolTokenPda,
  findQuickDealPda,
  findRoomPda,
  findRoyaleSettingsPda,
  getClosePlayerAccountInstructionAsync,
  getCloseQuickDealInstruction,
  getCloseRoomInstruction,
  getDepositWithSessionInstructions,
  getJoinRoomInstructionAsync,
  getPlayerAccountSize,
  getQuickDealSize,
  getQuickDrawInstruction,
  getQuickPredictInstructionAsync,
  getQuickRequestDealInstructionAsync,
  getQuickSettleInstructionAsync,
  getRoomSize,
  getRoyaleClaimInstruction,
  getRoyaleCommitInstruction,
  getRoyaleDrawInstruction,
  getRoyaleRevealPickInstruction,
  getRoyaleSettleRoundInstructionAsync,
  getScheduleRoomInstructionAsync,
  getStartRoomInstruction,
  getWithdrawInstructionAsync,
  isSet,
  PAUSE_QUICK,
  PAUSE_ROYALE,
  quickPayout,
  RoomStatus,
  randomSalt,
  royaleCommitment,
  sessionExpiry,
} from "@beagly/client";
import { leafHash, type Outcome, rootFromProof } from "@beagly/shared";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  createSolanaRpcFromTransport,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  estimateAndSetResourceLimitsFactory,
  estimateResourceLimitsFactory,
  fillTransactionMessageProvisoryResourceLimits,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  type Instruction,
  type KeyPairSigner,
  pipe,
  type Signature,
  sendAndConfirmTransactionFactory,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  setTransactionMessageLoadedAccountsDataSizeLimit,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import {
  fetchMaybeToken,
  fetchMint,
  findAssociatedTokenPda,
  getBurnCheckedInstruction,
  getCloseAccountInstruction,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  getMintToInstruction,
  getTokenSize,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import postgres from "postgres";
import {
  formatTusdc,
  isTransient,
  json,
  loadSigner,
  MAINNET_GENESIS,
  parseTusdc,
  TUSDC_DECIMALS,
  throttledTransport,
} from "./devnet-init.ts";

// ---------------------------------------------------------------------------------------------

/** Card sets published on devnet (contract/CLAUDE.md "Devnet state"). */
export const DEFAULT_QUICK_SET = 3;
export const DEFAULT_ROYALE_SET = 2;
/** Quick: cards dealt, of which the first two are predicted (one right, one wrong), the third skipped. */
export const QUICK_DEAL_COUNT = 3;
const QUICK_PREDICTED = 2;
/** Quick: tUSDC minted and deposited per run, in stakes (two predictions plus one spare). */
const QUICK_DEPOSIT_STAKES = 3n;
/** Lamports per signature (base fee; no priority fee is set). */
export const LAMPORTS_PER_SIGNATURE = 5_000n;
/** Minimum balance of a 0-byte system account: a fee payer may not drop below it. */
const SYSTEM_ACCOUNT_RENT = 890_880n;
/** Spare SOL the relayer must hold above the estimate. */
const RELAYER_MARGIN = 20_000_000n;
const BPS = 10_000n;
const CLOCK = address("SysvarC1ock11111111111111111111111111111111");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unhex = (s: string) => {
  if (!/^[0-9a-f]{64}$/.test(s)) throw new Error(`not a 32-byte hex value: ${s.slice(0, 80)}`);
  return new Uint8Array(Buffer.from(s, "hex"));
};
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A v1 message with provisory resource limits, before estimation. */
const buildDraft = (
  feePayer: KeyPairSigner,
  blockhash: Parameters<typeof setTransactionMessageLifetimeUsingBlockhash>[0],
  ixs: Instruction[],
) =>
  pipe(
    createTransactionMessage({ version: 1 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
    (m) => fillTransactionMessageProvisoryResourceLimits(m),
  );
type SendableDraft = ReturnType<typeof buildDraft>;

export interface SmokeKeys {
  /** Fee payer of every transaction and rent payer of player accounts, deals and token accounts. */
  relayer: KeyPairSigner;
  /** An admin of Config; schedules the room and pays its rent (returned by close_room). */
  authority: KeyPairSigner;
  /** tUSDC mint authority. Holds no SOL; it only signs the mints. */
  faucet: KeyPairSigner;
}

/** How the script waits for the chain: real time on devnet, time travel in the Surfpool test. */
export interface Waiter {
  /** Resolves once a slot later than `slot` has a hash in SlotHashes (a draw can use it). */
  untilSlot(slot: bigint): Promise<void>;
  /** Resolves once the cluster clock (Clock sysvar) reads at least `unixTs`. */
  untilTime(unixTs: bigint): Promise<void>;
}

export interface SmokeOptions {
  rpcUrl: string;
  wsUrl?: string;
  databaseUrl: string;
  dbSchema?: string;
  quickSetId?: number;
  royaleSetId?: number;
  royalePlayers?: number;
  /** Entry per player (base units); default the smallest entry RoyaleSettings allows. */
  royaleEntry?: bigint;
  royaleLeadSecs?: number;
  rpcIntervalMs?: number;
  /** Default: `chainWaiter` (polls the cluster in real time). */
  waiter?: Waiter;
  log?: (line: string) => void;
}

export interface TxRecord {
  label: string;
  signature: string;
  /** Compute units of the landed transaction (simulated value if the RPC did not return it). */
  computeUnits: number | null;
  cuSource: "landed" | "simulated";
  sizeBytes: number;
  signatures: number;
}

export interface Check {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
  /**
   * `false` for values other activity on the cluster can move at the same time (house vault
   * balance): a mismatch is reported but does not fail the run.
   */
  strict: boolean;
}

export interface Estimate {
  mode: "quick" | "royale";
  transactions: number;
  signatures: number;
  feesLamports: bigint;
  /** Rent paid during the run and returned by the closes at its end. */
  rentLockedLamports: { relayer: bigint; authority: bigint };
  tusdcMinted: bigint;
  notes: string[];
}

/** A failed run: `summary` holds everything sent before the failure. */
export class SmokeError extends Error {
  readonly summary: unknown;
  constructor(message: string, summary: unknown, options?: { cause?: unknown }) {
    super(message, options);
    this.summary = summary;
  }
}

/**
 * Polls the Clock sysvar (confirmed), the same clock the program checks: its slot for draws, its
 * unix timestamp for room start and windows.
 */
export function chainWaiter(
  rpc: ReturnType<typeof createSolanaRpcFromTransport>,
  log: (l: string) => void = () => {},
  pollMs = 400,
): Waiter {
  const read = async () => {
    const acc = await rpc
      .getAccountInfo(CLOCK, { encoding: "base64", commitment: "confirmed" })
      .send();
    const data = Buffer.from(acc.value?.data[0] ?? "", "base64");
    return { slot: data.readBigUInt64LE(0), unixTimestamp: data.readBigInt64LE(32) };
  };
  return {
    async untilSlot(slot) {
      // A slot's hash enters SlotHashes in the next slot; wait two more to be safe on skips.
      const until = Date.now() + 120_000;
      while ((await read()).slot <= slot + 2n) {
        if (Date.now() > until) throw new Error(`slot ${slot} not reached after 120 s`);
        await sleep(pollMs);
      }
    },
    async untilTime(unixTs) {
      const first = (await read()).unixTimestamp;
      if (first >= unixTs) return;
      const until = Date.now() + Number(unixTs - first) * 1000 + 180_000;
      log(`  waiting ${unixTs - first} s for cluster time ${unixTs}`);
      for (;;) {
        const now = (await read()).unixTimestamp;
        if (now >= unixTs) return;
        if (Date.now() > until) throw new Error(`cluster clock did not reach ${unixTs}`);
        await sleep(Math.min(Number(unixTs - now) * 1000, 2_000, pollMs * 5));
      }
    },
  };
}

interface Leaf {
  leafIndex: number;
  outcome: Outcome;
  metaHash: Uint8Array;
  salt: Uint8Array;
  proof: Uint8Array[];
}

interface Player {
  label: string;
  owner: KeyPairSigner;
  session: KeyPairSigner;
  account: Address;
  ownerToken: Address;
  minted: bigint;
}

const playerView = (p: Player) => ({
  owner: p.owner.address,
  sessionKey: p.session.address,
  playerAccount: p.account,
  ownerToken: p.ownerToken,
});

export function createSmoke(opts: SmokeOptions, keys: SmokeKeys) {
  const log = opts.log ?? ((l: string) => console.error(l));
  const rpc = createSolanaRpcFromTransport(
    throttledTransport(opts.rpcUrl, opts.rpcIntervalMs ?? 150),
  );
  const rpcSubscriptions = createSolanaRpcSubscriptions(
    opts.wsUrl ?? opts.rpcUrl.replace(/^http/, "ws"),
  );
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });
  const estimate = estimateResourceLimitsFactory({ rpc });
  // Same headroom as devnet-init: 10% on both measured limits.
  const estimateAndSet = estimateAndSetResourceLimitsFactory((async (m, c) => {
    const r = await estimate(m, c);
    return {
      computeUnitLimit: Math.min(1_400_000, Math.ceil(r.computeUnitLimit * 1.1) + 1_000),
      loadedAccountsDataSizeLimit: Math.ceil((r.loadedAccountsDataSizeLimit ?? 0) * 1.1) + 4_096,
    };
  }) as typeof estimate);
  const waiter = opts.waiter ?? chainWaiter(rpc, log);
  const quickSetId = opts.quickSetId ?? DEFAULT_QUICK_SET;
  const royaleSetId = opts.royaleSetId ?? DEFAULT_ROYALE_SET;
  const nPlayers = opts.royalePlayers ?? 3;
  const leadSecs = BigInt(opts.royaleLeadSecs ?? 30);

  // ---- cluster ----

  let genesis: string | null = null;
  async function cluster() {
    genesis ??= await rpc.getGenesisHash().send();
    if (genesis === MAINNET_GENESIS)
      throw new Error("refusing to run: this RPC is Solana mainnet; the smoke test is for devnet");
    return genesis;
  }

  const clock = async () => {
    const acc = await rpc
      .getAccountInfo(CLOCK, { encoding: "base64", commitment: "confirmed" })
      .send();
    const data = Buffer.from(acc.value?.data[0] ?? "", "base64");
    return { slot: data.readBigUInt64LE(0), unixTimestamp: data.readBigInt64LE(32) };
  };
  const sol = async (a: Address) =>
    (await rpc.getBalance(a, { commitment: "confirmed" }).send()).value;
  const tokenBalance = async (a: Address) => {
    const t = await fetchMaybeToken(rpc, a, { commitment: "confirmed" });
    return t.exists ? t.data.amount : null;
  };

  // ---- sending ----

  async function landedCu(signature: Signature): Promise<number | null> {
    for (let i = 0; i < 3; i++) {
      const t = await rpc
        .getTransaction(signature, {
          commitment: "confirmed",
          encoding: "json",
          maxSupportedTransactionVersion: 1,
        } as never)
        .send()
        .catch(() => null);
      const cu = (t as { meta?: { computeUnitsConsumed?: bigint | number } } | null)?.meta
        ?.computeUnitsConsumed;
      if (cu !== undefined && cu !== null) return Number(cu);
      await sleep(500);
    }
    return null;
  }

  /** After a transient send failure: did the transaction land, fail, or expire unseen? */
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
      await sleep(2_000);
    }
  }

  /**
   * A clear error for a transaction whose simulation failed: the program logs from the estimate's
   * simulation, or (when the error carries none) from a simulation of the signed message with the
   * maximum limits.
   */
  async function simulationFailure(label: string, draft: SendableDraft, e: unknown) {
    let logs: readonly string[] | undefined;
    let reason: unknown;
    for (let cur: unknown = e; cur; cur = (cur as { cause?: unknown }).cause) {
      const ctx = (cur as { context?: { logs?: readonly string[] } }).context;
      if (!logs && ctx?.logs?.length) logs = ctx.logs;
      reason = cur;
    }
    if (!logs) {
      const signed = await signTransactionMessageWithSigners(
        pipe(
          draft,
          (m) => setTransactionMessageComputeUnitLimit(1_400_000, m),
          (m) => setTransactionMessageLoadedAccountsDataSizeLimit(64 * 1024 * 1024, m),
        ),
      );
      const sim = await rpc
        .simulateTransaction(getBase64EncodedWireTransaction(signed), {
          encoding: "base64",
          commitment: "confirmed",
          sigVerify: true,
        })
        .send();
      logs = sim.value.logs ?? [];
      if (sim.value.err) reason = sim.value.err;
    }
    return new Error(
      `${label}: simulation failed: ${typeof reason === "object" && !(reason instanceof Error) ? json(reason) : errMsg(reason)}\n${logs.join("\n")}`,
      { cause: e },
    );
  }

  /**
   * Builds a v1 message, measures its compute and loaded-data limits by simulation, signs it,
   * simulates the signed transaction (logs printed on failure) and only then sends it. A transient
   * failure is retried only once the first transaction is known to have expired unseen, so
   * nothing is ever executed twice.
   */
  async function send(
    txs: TxRecord[],
    label: string,
    ixs: Instruction[],
    feePayer: KeyPairSigner = keys.relayer,
  ): Promise<TxRecord> {
    await cluster();
    for (let attempt = 1; ; attempt++) {
      const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
      const draft = buildDraft(feePayer, blockhash, ixs);
      const estimated = await estimateAndSet(draft, { commitment: "confirmed" }).then(
        (m) => ({ ok: true as const, m }),
        (e: unknown) => ({ ok: false as const, e }),
      );
      if (!estimated.ok) {
        const e = estimated.e;
        if (isTransient(e) && attempt < 5) {
          log(`  retry ${label} (${attempt}): ${errMsg(e)}`);
          await sleep(2_000 * attempt);
          continue;
        }
        throw await simulationFailure(label, draft, e);
      }
      const tx = await signTransactionMessageWithSigners(estimated.m);
      const wire = getBase64EncodedWireTransaction(tx);
      const sim = await rpc
        .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed", sigVerify: true })
        .send();
      if (sim.value.err)
        throw new Error(
          `${label}: simulation failed: ${json(sim.value.err)}\n${(sim.value.logs ?? []).join("\n")}`,
        );
      const signature = getSignatureFromTransaction(tx);
      try {
        await sendAndConfirm(tx as Parameters<typeof sendAndConfirm>[0], {
          commitment: "confirmed",
        });
      } catch (e) {
        if (!isTransient(e) || attempt >= 5)
          throw new Error(`${label}: ${errMsg(e)} (signature ${signature})`, { cause: e });
        const o = await outcomeOf(signature, blockhash.lastValidBlockHeight);
        if (typeof o === "object")
          throw new Error(`${label}: failed onchain: ${json(o.err)} (signature ${signature})`);
        if (o === "expired") {
          log(`  retry ${label} (${attempt}): ${errMsg(e)}; the first attempt expired unseen`);
          continue;
        }
      }
      const landed = await landedCu(signature);
      const rec: TxRecord = {
        label,
        signature,
        computeUnits: landed ?? (sim.value.unitsConsumed ? Number(sim.value.unitsConsumed) : null),
        cuSource: landed !== null ? "landed" : "simulated",
        sizeBytes: getBase64Encoder().encode(wire).length,
        signatures: Object.keys(tx.signatures).length,
      };
      txs.push(rec);
      log(`  sent ${label}: ${signature} (${rec.computeUnits ?? "?"} CU, ${rec.sizeBytes} B)`);
      return rec;
    }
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
        application_name: "beagly-devnet-smoke",
        default_transaction_read_only: true,
      } as Record<string, string | boolean>,
    });
    return sqlConn;
  };
  async function closeDb() {
    const c = sqlConn;
    sqlConn = null;
    if (c) await c.end();
  }

  /** The set's header; refuses a set whose stored root is not the onchain root. */
  async function checkSetRoot(setId: number, onchainRoot: Uint8Array) {
    const [row] = await db().begin(
      "read only",
      (tx) =>
        tx`SELECT kind, leaf_count, depth, merkle_root FROM card_sets WHERE set_id = ${setId}`,
    );
    if (!row) throw new Error(`set ${setId} not found in ${opts.dbSchema ?? "dataset"}.card_sets`);
    if (row.merkle_root !== hex(onchainRoot))
      throw new Error(
        `set ${setId}: database root ${row.merkle_root} is not the onchain root ${hex(onchainRoot)}`,
      );
    return { kind: String(row.kind), leafCount: Number(row.leaf_count), depth: Number(row.depth) };
  }

  /** Leaves with their proofs; every leaf hash and proof is checked against the onchain root. */
  async function readLeaves(setId: number, root: Uint8Array, indices: number[]) {
    const rows = await db().begin(
      "read only",
      (tx) => tx`
        SELECT leaf_index, outcome, meta_hash, salt, leaf_hash, proof FROM card_set_leaves
        WHERE set_id = ${setId} AND leaf_index IN ${tx(indices)}`,
    );
    const out = new Map<number, Leaf>();
    for (const r of rows) {
      const i = Number(r.leaf_index);
      const outcome = Number(r.outcome) as Outcome;
      if (outcome !== 0 && outcome !== 1) throw new Error(`set ${setId}: leaf ${i} bad outcome`);
      const metaHash = unhex(r.meta_hash);
      const salt = unhex(r.salt);
      const h = leafHash(setId, i, outcome, metaHash, salt);
      if (hex(h) !== r.leaf_hash) throw new Error(`set ${setId}: leaf ${i} hash mismatch`);
      const proof = (r.proof as string[]).map(unhex);
      if (hex(rootFromProof(h, i, proof)) !== hex(root))
        throw new Error(`set ${setId}: proof of leaf ${i} does not reach the onchain root`);
      out.set(i, { leafIndex: i, outcome, metaHash, salt, proof });
    }
    for (const i of indices)
      if (!out.has(i)) throw new Error(`set ${setId}: leaf ${i} missing in card_set_leaves`);
    return out;
  }

  // ---- shared steps ----

  const configPda = findConfigPda();
  const accounts = async () => {
    const [config] = await configPda;
    const [house] = await findHousePda();
    const [houseToken] = await findHouseTokenPda();
    const [poolToken] = await findPoolTokenPda();
    return { config, house, houseToken, poolToken };
  };

  async function common() {
    const genesisHash = await cluster();
    const a = await accounts();
    const config = (await fetchConfig(rpc, a.config, { commitment: "confirmed" })).data;
    const mint = await fetchMint(rpc, config.mint, { commitment: "confirmed" });
    const mintAuthority =
      mint.data.mintAuthority.__option === "Some" ? mint.data.mintAuthority.value : null;
    if (mintAuthority !== keys.faucet.address)
      throw new Error(
        `tUSDC mint authority is ${mintAuthority ?? "none"}, not the faucet key ${keys.faucet.address}`,
      );
    if (mint.data.decimals !== TUSDC_DECIMALS)
      throw new Error(`tUSDC has ${mint.data.decimals} decimals, expected ${TUSDC_DECIMALS}`);
    const notes: string[] = [];
    if (config.relayer !== keys.relayer.address)
      notes.push(
        `Config.relayer is ${config.relayer}, not the relayer key ${keys.relayer.address} (only private rooms need it; this run uses a public room)`,
      );
    return { genesisHash, ...a, config, mint: config.mint, notes };
  }

  async function rent(bytes: number) {
    return rpc.getMinimumBalanceForRentExemption(BigInt(bytes)).send();
  }

  /** A fresh wallet funded by the faucet, then deposit + session key in one wallet signature. */
  async function newPlayer(
    txs: TxRecord[],
    label: string,
    mint: Address,
    amount: bigint,
    limit: bigint,
  ): Promise<Player> {
    const owner = await generateKeyPairSigner();
    const { signer: session } = await createSessionKey();
    const [ownerToken] = await findAssociatedTokenPda({
      owner: owner.address,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    await send(txs, `${label}: faucet mints ${formatTusdc(amount)} tUSDC`, [
      await getCreateAssociatedTokenIdempotentInstructionAsync({
        payer: keys.relayer,
        owner: owner.address,
        mint,
      }),
      getMintToInstruction({ mint, token: ownerToken, mintAuthority: keys.faucet, amount }),
    ]);
    const now = (await clock()).unixTimestamp;
    await send(
      txs,
      `${label}: deposit + set_session`,
      await getDepositWithSessionInstructions({
        owner,
        payer: keys.relayer,
        mint,
        ownerToken,
        amount,
        sessionKey: session.address,
        expiry: sessionExpiry(now, 2),
        limit,
      }),
    );
    const [account] = await findPlayerAccountPda({ owner: owner.address });
    return { label, owner, session, account, ownerToken, minted: amount };
  }

  /** Withdraw everything + close the player account (owner signs), then burn + close the wallet's
   * token account. Returns the wallet's tUSDC after the withdraw (before the burn). */
  async function cashOut(txs: TxRecord[], p: Player, mint: Address, poolToken: Address) {
    const balance = (await fetchPlayerAccount(rpc, p.account, { commitment: "confirmed" })).data
      .balance;
    const ixs: Instruction[] = [];
    if (balance > 0n)
      ixs.push(
        await getWithdrawInstructionAsync({
          owner: p.owner,
          playerAccount: p.account,
          mint,
          destination: p.ownerToken,
          poolToken,
          amount: balance,
        }),
      );
    ixs.push(
      await getClosePlayerAccountInstructionAsync({
        owner: p.owner,
        playerAccount: p.account,
        rentPayer: keys.relayer.address,
      }),
    );
    await send(
      txs,
      balance > 0n
        ? `${p.label}: withdraw ${formatTusdc(balance)} + close_player_account`
        : `${p.label}: close_player_account`,
      ixs,
    );
    const wallet = (await tokenBalance(p.ownerToken)) ?? 0n;
    const burn: Instruction[] = [];
    if (wallet > 0n)
      burn.push(
        getBurnCheckedInstruction({
          account: p.ownerToken,
          mint,
          authority: p.owner,
          amount: wallet,
          decimals: TUSDC_DECIMALS,
        }),
      );
    burn.push(
      getCloseAccountInstruction({
        account: p.ownerToken,
        destination: keys.relayer.address,
        owner: p.owner,
      }),
    );
    await send(txs, `${p.label}: burn test tUSDC + close token account`, burn);
    return { withdrawn: balance, walletAfterWithdraw: wallet };
  }

  const check = (
    checks: Check[],
    name: string,
    expected: unknown,
    actual: unknown,
    strict = true,
  ) => {
    const e = typeof expected === "string" ? expected : json(expected);
    const a = typeof actual === "string" ? actual : json(actual);
    const c = { name, expected: e, actual: a, ok: e === a, strict };
    checks.push(c);
    if (!c.ok)
      log(
        `  CHECK ${strict ? "FAILED" : "differs (not strict)"}: ${name}: expected ${e}, got ${a}`,
      );
    return c.ok;
  };

  // ---- estimates and preflight ----

  async function quickPreflight() {
    const c = await common();
    const [cardSetAddr] = await findCardSetPda(quickSetId);
    const cs = (await fetchCardSet(rpc, cardSetAddr, { commitment: "confirmed" })).data;
    if (cs.kind !== CardSetKind.Quick)
      throw new Error(`card set ${quickSetId} is ${CardSetKind[cs.kind]}, not Quick`);
    if (cs.leafCount - cs.usedCount < QUICK_DEAL_COUNT)
      throw new Error(
        `card set ${quickSetId} has ${cs.leafCount - cs.usedCount} unused cards left`,
      );
    if (cs.stake <= 0n) throw new Error(`card set ${quickSetId} has no stake`);
    if (c.config.paused & PAUSE_QUICK) throw new Error("Quick is paused in Config");
    const db = await checkSetRoot(quickSetId, Uint8Array.from(cs.merkleRoot));
    const houseBal = (await tokenBalance(c.houseToken)) ?? 0n;
    const house = (await fetchHouseVault(rpc, c.house, { commitment: "confirmed" })).data;
    const free = houseBal - house.reservedLiability;
    const h = c.config.params.houseEdgeBps;
    const worstProfit = [0, 1].reduce((m, side) => {
      const p = quickPayout(cs.stake, side, cs.pRugBps, h) - cs.stake;
      return p > m ? p : m;
    }, 0n);
    const cap = (free * BigInt(c.config.params.maxLiabilityBps)) / BPS;
    if (worstProfit > cap)
      throw new Error(
        `house too small: profit ${formatTusdc(worstProfit)} > ${c.config.params.maxLiabilityBps} bps of the free vault (${formatTusdc(free)})`,
      );
    return { ...c, cardSet: cardSetAddr, cs, db };
  }

  async function quickEstimate(): Promise<Estimate> {
    const pre = await quickPreflight();
    // mint 2, deposit+session 2, request 2, draw 1, predict+settle 2×2, close deal 2,
    // withdraw+close 2, burn+close 2 signatures.
    const transactions = 9;
    const signatures = 2 + 2 + 2 + 1 + 2 * QUICK_PREDICTED + 2 + 2 + 2;
    const relayerRent =
      (await rent(getTokenSize())) +
      (await rent(getPlayerAccountSize())) +
      (await rent(getQuickDealSize()));
    return {
      mode: "quick",
      transactions,
      signatures,
      feesLamports: BigInt(signatures) * LAMPORTS_PER_SIGNATURE,
      rentLockedLamports: { relayer: relayerRent, authority: 0n },
      tusdcMinted: pre.cs.stake * QUICK_DEPOSIT_STAKES,
      notes: [
        `Quick set ${quickSetId} (${pre.db.leafCount} cards, depth ${pre.db.depth}), stake ${formatTusdc(pre.cs.stake)} tUSDC, ${pre.cs.leafCount - pre.cs.usedCount} cards unused; this run uses ${QUICK_DEAL_COUNT} for good`,
        ...pre.notes,
      ],
    };
  }

  async function royalePreflight() {
    const c = await common();
    const [cardSetAddr] = await findCardSetPda(royaleSetId);
    const cs = (await fetchCardSet(rpc, cardSetAddr, { commitment: "confirmed" })).data;
    if (cs.kind !== CardSetKind.Royale)
      throw new Error(`card set ${royaleSetId} is ${CardSetKind[cs.kind]}, not Royale`);
    if (c.config.paused & PAUSE_ROYALE) throw new Error("Battle Royale is paused in Config");
    if (!c.config.admins.slice(0, c.config.adminCount).includes(keys.authority.address))
      throw new Error(`the authority key ${keys.authority.address} is not an admin`);
    const settings = (
      await fetchRoyaleSettings(rpc, (await findRoyaleSettingsPda())[0], {
        commitment: "confirmed",
      })
    ).data.params;
    if (!Number.isInteger(nPlayers) || nPlayers < 2 || nPlayers > settings.maxPlayers)
      throw new Error(`players must be 2..${settings.maxPlayers}, got ${nPlayers}`);
    if (nPlayers - 1 > settings.roundsMax)
      throw new Error(
        `${nPlayers} players need ${nPlayers - 1} rounds > rounds_max ${settings.roundsMax}`,
      );
    const allowed = settings.allowedEntries.filter((e) => e > 0n);
    const entry = opts.royaleEntry ?? allowed.reduce((m, e) => (e < m ? e : m));
    if (!allowed.includes(entry))
      throw new Error(
        `entry ${formatTusdc(entry)} not allowed (${allowed.map(formatTusdc).join(", ")})`,
      );
    if (leadSecs < settings.minLeadSecs || leadSecs > settings.maxLeadSecs)
      throw new Error(
        `lead ${leadSecs} s outside the allowed ${settings.minLeadSecs}..${settings.maxLeadSecs} s`,
      );
    const db = await checkSetRoot(royaleSetId, Uint8Array.from(cs.merkleRoot));
    return { ...c, cardSet: cardSetAddr, cs, settings, entry, db };
  }

  async function royaleEstimate(): Promise<Estimate> {
    const pre = await royalePreflight();
    const n = nPlayers;
    const rounds = n - 1;
    // Per player: mint 2, deposit+session 2, join 2, withdraw+close 2, burn+close 2.
    let signatures = n * 10 + 2 /* schedule */ + 1 /* start */ + n /* claims */ + 1; /* close */
    let transactions = n * 5 + 1 + 1 + n + 1;
    for (let r = 0; r < rounds; r++) {
      const alive = n - r;
      signatures += 1 /* draw */ + 2 * alive /* commits */ + alive /* reveals */ + 1; /* settle */
      transactions += 1 + alive + alive + 1;
    }
    return {
      mode: "royale",
      transactions,
      signatures,
      feesLamports: BigInt(signatures) * LAMPORTS_PER_SIGNATURE,
      rentLockedLamports: {
        relayer: BigInt(n) * ((await rent(getTokenSize())) + (await rent(getPlayerAccountSize()))),
        authority: await rent(getRoomSize()),
      },
      tusdcMinted: BigInt(n) * pre.entry,
      notes: [
        `Royale set ${royaleSetId} (${pre.db.leafCount} cards, depth ${pre.db.depth}); ${n} players, entry ${formatTusdc(pre.entry)} tUSDC, fee ${pre.settings.feeBps} bps, ${rounds} round(s) of pick ${pre.settings.pickTimeSecs} s + reveal ${pre.settings.revealTimeSecs} s at most; room starts ${leadSecs} s after scheduling`,
        ...pre.notes,
      ],
    };
  }

  /** Refuses when the relayer or authority cannot cover the run. */
  async function checkFunds(estimates: Estimate[]) {
    const fees = estimates.reduce((s, e) => s + e.feesLamports, 0n);
    const relayerRent = estimates.reduce((s, e) => s + e.rentLockedLamports.relayer, 0n);
    const authorityRent = estimates.reduce((s, e) => s + e.rentLockedLamports.authority, 0n);
    const relayerNeeds = fees + relayerRent + SYSTEM_ACCOUNT_RENT + RELAYER_MARGIN;
    const relayerHas = await sol(keys.relayer.address);
    if (relayerHas < relayerNeeds)
      throw new Error(
        `relayer ${keys.relayer.address} holds ${relayerHas} lamports, needs ${relayerNeeds}`,
      );
    if (authorityRent > 0n) {
      const authorityHas = await sol(keys.authority.address);
      if (authorityHas < authorityRent + SYSTEM_ACCOUNT_RENT)
        throw new Error(
          `authority ${keys.authority.address} holds ${authorityHas} lamports, needs ${authorityRent + SYSTEM_ACCOUNT_RENT} for the room rent`,
        );
    }
    return { relayerHas, relayerNeeds };
  }

  // ---- Quick ----

  async function quick() {
    const txs: TxRecord[] = [];
    const checks: Check[] = [];
    const summary: Record<string, unknown> = { mode: "quick", txs, checks };
    try {
      log(`quick: set ${quickSetId}`);
      const pre = await quickPreflight();
      const { cs, config } = pre;
      const stake = cs.stake;
      const h = config.params.houseEdgeBps;
      const deposit = stake * QUICK_DEPOSIT_STAKES;
      Object.assign(summary, {
        cardSet: pre.cardSet,
        setId: quickSetId,
        stake,
        pRugBps: cs.pRugBps,
        houseEdgeBps: h,
      });
      const relayerBefore = await sol(keys.relayer.address);
      const houseBefore = (await tokenBalance(pre.houseToken)) ?? 0n;
      const usedBefore = cs.usedCount;

      const p = await newPlayer(txs, "quick player", pre.mint, deposit, deposit);
      summary.player = playerView(p);
      const afterDeposit = (await fetchPlayerAccount(rpc, p.account, { commitment: "confirmed" }))
        .data;
      check(checks, "internal balance after deposit", deposit, afterDeposit.balance);
      check(checks, "session key registered", p.session.address, afterDeposit.sessionKey);
      check(checks, "player wallet tUSDC after deposit", 0n, await tokenBalance(p.ownerToken));
      check(checks, "player wallet holds no SOL", 0n, await sol(p.owner.address));

      const [quickDeal] = await findQuickDealPda(p.account, afterDeposit.dealSeq);
      summary.quickDeal = quickDeal;
      await send(txs, `quick_request_deal(${QUICK_DEAL_COUNT})`, [
        await getQuickRequestDealInstructionAsync({
          signer: p.session,
          payer: keys.relayer,
          playerAccount: p.account,
          cardSet: pre.cardSet,
          quickDeal,
          count: QUICK_DEAL_COUNT,
        }),
      ]);
      const requested = (await fetchQuickDeal(rpc, quickDeal, { commitment: "confirmed" })).data;
      log(`  waiting for seed slot ${requested.seedSlot}`);
      await waiter.untilSlot(requested.seedSlot);
      await send(txs, "quick_draw", [getQuickDrawInstruction({ quickDeal, cardSet: pre.cardSet })]);
      const dealt = (await fetchQuickDeal(rpc, quickDeal, { commitment: "confirmed" })).data;
      check(checks, "deal status", "Dealt", DealStatus[dealt.status]);
      check(checks, "deal stake = CardSet.stake", stake, dealt.stake);
      const leafIdx = dealt.cards.slice(0, QUICK_DEAL_COUNT);
      const csAfterDraw = (await fetchCardSet(rpc, pre.cardSet, { commitment: "confirmed" })).data;
      const usedBit = (i: number) => ((csAfterDraw.used[i >> 3] ?? 0) >> (i & 7)) & 1;
      check(
        checks,
        "CardSet.used bit set for every drawn card",
        leafIdx.map(() => 1),
        leafIdx.map(usedBit),
      );
      check(checks, "drawn cards are distinct", leafIdx.length, new Set(leafIdx).size);
      check(
        checks,
        "CardSet.usedCount grew by at least the deal",
        true,
        csAfterDraw.usedCount - usedBefore >= QUICK_DEAL_COUNT,
      );

      const leaves = await readLeaves(quickSetId, Uint8Array.from(cs.merkleRoot), leafIdx);
      const cards: Record<string, unknown>[] = [];
      let expectedBalance = deposit;
      let expectedHouse = houseBefore;
      for (let k = 0; k < QUICK_DEAL_COUNT; k++) {
        const leaf = leaves.get(leafIdx[k] as number) as Leaf;
        if (k >= QUICK_PREDICTED) {
          cards.push({ cardIndex: k, leaf: leaf.leafIndex, skipped: true });
          continue;
        }
        // Card 0 is predicted right, card 1 wrong, so both settle paths run.
        const right = k === 0;
        const side = right ? leaf.outcome : leaf.outcome ^ 1;
        await send(txs, `quick_predict + quick_settle card ${k} (${right ? "right" : "wrong"})`, [
          await getQuickPredictInstructionAsync({
            signer: p.session,
            houseToken: pre.houseToken,
            playerAccount: p.account,
            quickDeal,
            cardSet: pre.cardSet,
            cardIndex: k,
            side,
          }),
          await getQuickSettleInstructionAsync({
            playerAccount: p.account,
            quickDeal,
            cardSet: pre.cardSet,
            mint: pre.mint,
            poolToken: pre.poolToken,
            houseToken: pre.houseToken,
            cardIndex: k,
            outcome: leaf.outcome,
            metaHash: leaf.metaHash,
            salt: leaf.salt,
            proof: leaf.proof,
          }),
        ]);
        const payout = quickPayout(stake, side, cs.pRugBps, h);
        const d = (await fetchQuickDeal(rpc, quickDeal, { commitment: "confirmed" })).data;
        check(checks, `card ${k}: payout recorded = quickPayout`, payout, d.payouts[k]);
        check(checks, `card ${k}: settled`, 1, (d.settledMask >> k) & 1);
        expectedBalance += right ? payout - stake : -stake;
        expectedHouse += right ? -(payout - stake) : stake;
        const bal = (await fetchPlayerAccount(rpc, p.account, { commitment: "confirmed" })).data
          .balance;
        check(checks, `card ${k}: internal balance`, expectedBalance, bal);
        cards.push({
          cardIndex: k,
          leaf: leaf.leafIndex,
          outcome: leaf.outcome === 1 ? "RUG" : "RUN",
          side: side === 1 ? "RUG" : "RUN",
          right,
          payout,
          balanceAfter: bal,
        });
      }
      summary.cards = cards;
      const final = (await fetchQuickDeal(rpc, quickDeal, { commitment: "confirmed" })).data;
      check(checks, "skipped card was never predicted", 0, (final.predictedMask >> 2) & 1);
      const houseAfter = (await tokenBalance(pre.houseToken)) ?? 0n;
      check(
        checks,
        "house vault delta (+stake lost, -profit paid)",
        expectedHouse - houseBefore,
        houseAfter - houseBefore,
        false,
      );

      await send(txs, "close_quick_deal", [
        getCloseQuickDealInstruction({
          signer: p.session,
          playerAccount: p.account,
          quickDeal,
          rentPayer: keys.relayer.address,
        }),
      ]);
      check(
        checks,
        "QuickDeal closed",
        null,
        (await rpc.getAccountInfo(quickDeal, { commitment: "confirmed" }).send()).value,
      );
      const out = await cashOut(txs, p, pre.mint, pre.poolToken);
      check(checks, "withdrawn = final internal balance", expectedBalance, out.withdrawn);
      check(checks, "wallet tUSDC after withdraw", expectedBalance, out.walletAfterWithdraw);
      check(
        checks,
        "PlayerAccount closed",
        null,
        (await rpc.getAccountInfo(p.account, { commitment: "confirmed" }).send()).value,
      );
      const relayerAfter = await sol(keys.relayer.address);
      summary.balances = {
        player: {
          minted: deposit,
          deposited: deposit,
          internalAfterPlay: expectedBalance,
          withdrawn: out.withdrawn,
          netTusdc: expectedBalance - deposit,
        },
        houseVault: { before: houseBefore, after: houseAfter },
        relayerLamports: {
          before: relayerBefore,
          after: relayerAfter,
          spent: relayerBefore - relayerAfter,
        },
      };
    } catch (e) {
      throw new SmokeError(`quick: ${errMsg(e)}`, summary, { cause: e });
    } finally {
      await closeDb();
    }
    return finish(summary, checks);
  }

  // ---- Battle Royale ----

  async function royale() {
    const txs: TxRecord[] = [];
    const checks: Check[] = [];
    const summary: Record<string, unknown> = { mode: "royale", txs, checks };
    try {
      log(`royale: set ${royaleSetId}, ${nPlayers} players`);
      const pre = await royalePreflight();
      const { cs, entry, settings } = pre;
      const root = Uint8Array.from(cs.merkleRoot);
      Object.assign(summary, { cardSet: pre.cardSet, setId: royaleSetId, entry, settings });
      const relayerBefore = await sol(keys.relayer.address);
      const authorityBefore = await sol(keys.authority.address);

      const players: Player[] = [];
      for (let i = 0; i < nPlayers; i++)
        players.push(await newPlayer(txs, `player ${i}`, pre.mint, entry, entry));
      summary.players = players.map(playerView);

      // A room id nobody uses yet.
      let roomId = 0n;
      let room: Address = address("11111111111111111111111111111111");
      for (;;) {
        roomId = BigInt.asUintN(63, Buffer.from(randomSalt()).readBigUInt64LE(0));
        [room] = await findRoomPda({ roomId });
        if (!(await fetchMaybeRoom(rpc, room, { commitment: "confirmed" })).exists) break;
      }
      Object.assign(summary, { roomId, room });
      const houseBefore = (await tokenBalance(pre.houseToken)) ?? 0n;
      const startTs = (await clock()).unixTimestamp + leadSecs;
      await send(
        txs,
        `schedule_room ${roomId}`,
        [
          await getScheduleRoomInstructionAsync({
            admin: keys.authority,
            cardSet: pre.cardSet,
            roomId,
            entry,
            startTs,
            private: false,
          }),
        ],
        keys.relayer,
      );
      await Promise.all(
        players.map(async (p) =>
          send(txs, `${p.label}: join_room`, [
            await getJoinRoomInstructionAsync({
              signer: p.session,
              playerAccount: p.account,
              room,
            }),
          ]),
        ),
      );
      let r = (await fetchRoom(rpc, room, { commitment: "confirmed" })).data;
      check(checks, "players joined", nPlayers, r.playerCount);
      check(checks, "pot = N × E", BigInt(nPlayers) * entry, r.pot);
      // Player order in the room follows the join order; map PlayerAccount -> room index.
      const index = new Map(r.players.slice(0, r.playerCount).map((a, i) => [a, i]));
      const inRoom = players.map((p) => index.get(p.account) as number);
      for (const p of players)
        check(
          checks,
          `${p.label}: internal balance after join`,
          0n,
          (await fetchPlayerAccount(rpc, p.account, { commitment: "confirmed" })).data.balance,
        );

      await waiter.untilTime(startTs);
      await send(txs, "start_room", [getStartRoomInstruction({ room, cardSet: pre.cardSet })]);

      const rounds: Record<string, unknown>[] = [];
      for (let guard = 0; guard <= settings.roundsMax; guard++) {
        r = (await fetchRoom(rpc, room, { commitment: "confirmed" })).data;
        if (r.status === RoomStatus.Finished) break;
        if (r.status === RoomStatus.AwaitingDraw) {
          await waiter.untilSlot(r.seedSlot);
          await send(txs, `royale_draw round ${r.round}`, [
            getRoyaleDrawInstruction({ room, cardSet: pre.cardSet }),
          ]);
          r = (await fetchRoom(rpc, room, { commitment: "confirmed" })).data;
        }
        if (r.status !== RoomStatus.Picking)
          throw new Error(`room is ${RoomStatus[r.status]} in round ${r.round}, expected Picking`);
        const round = r.round;
        const leaf = (await readLeaves(royaleSetId, root, [r.card])).get(r.card) as Leaf;
        // Player 0 is always right; player i>0 is right while i < N-1-round, so one drops per round.
        const plan = players.map((_, i) => i === 0 || i < nPlayers - 1 - round);
        const aliveBefore = r.alive;
        const picks = players
          .map((p, i) => ({ p, i, at: inRoom[i] as number }))
          .filter(({ at }) => isSet(aliveBefore, at))
          .map(({ p, i, at }) => {
            const side = (plan[i] ? leaf.outcome : leaf.outcome ^ 1) as 0 | 1;
            return { p, i, at, side, salt: randomSalt() };
          });
        const drawId = r.drawId;
        await Promise.all(
          picks.map(({ p, side, salt }) =>
            send(txs, `${p.label}: royale_commit round ${round}`, [
              getRoyaleCommitInstruction({
                signer: p.session,
                playerAccount: p.account,
                room,
                commitment: royaleCommitment(drawId, p.account, side, salt),
              }),
            ]),
          ),
        );
        r = (await fetchRoom(rpc, room, { commitment: "confirmed" })).data;
        if ((r.committed & r.alive) !== r.alive) await waiter.untilTime(r.pickDeadline);
        await Promise.all(
          picks
            .filter(({ at }) => isSet(r.committed, at))
            .map(({ p, at, side, salt }) =>
              send(txs, `${p.label}: royale_reveal_pick round ${round}`, [
                getRoyaleRevealPickInstruction({ room, index: at, side, salt }),
              ]),
            ),
        );
        r = (await fetchRoom(rpc, room, { commitment: "confirmed" })).data;
        if ((r.revealed & r.alive) !== (r.committed & r.alive))
          await waiter.untilTime(r.revealDeadline);
        await send(txs, `royale_settle_round ${round}`, [
          await getRoyaleSettleRoundInstructionAsync({
            room,
            cardSet: pre.cardSet,
            mint: pre.mint,
            poolToken: pre.poolToken,
            houseToken: pre.houseToken,
            outcome: leaf.outcome,
            metaHash: leaf.metaHash,
            salt: leaf.salt,
            proof: leaf.proof,
          }),
        ]);
        r = (await fetchRoom(rpc, room, { commitment: "confirmed" })).data;
        const expectedAlive = picks
          .filter(({ i }) => plan[i])
          .reduce((m, { at }) => m | (1 << at), 0);
        check(checks, `round ${round}: alive after settle`, expectedAlive, r.alive);
        rounds.push({
          round,
          card: leaf.leafIndex,
          outcome: leaf.outcome === 1 ? "RUG" : "RUN",
          picks: picks.map(({ i, side }) => ({
            player: i,
            side: side === 1 ? "RUG" : "RUN",
            right: plan[i],
          })),
          aliveAfter: r.alive,
          status: RoomStatus[r.status],
        });
      }
      summary.rounds = rounds;
      check(checks, "room finished", "Finished", RoomStatus[r.status]);
      check(checks, "rounds played = N - 1", nPlayers - 1, r.round);
      const winnerAt = inRoom[0] as number;
      check(checks, "survivor is player 0", 1 << winnerAt, r.alive);

      // game-modes.md §2: Pot = N × E × (1 − f), each survivor gets Pot / |alive|. The program
      // rounds the fee down and sends the split's remainder to the house too.
      const pot = BigInt(nPlayers) * entry;
      const fee = (pot * BigInt(settings.feeBps)) / BPS;
      const survivors = BigInt(bitCount(r.alive));
      const share = (pot - fee) / survivors;
      const toHouse = pot - share * survivors;
      check(checks, "share = N·E·(1 − f) / survivors (game-modes.md §2)", share, r.share);
      check(checks, "fee to house = N·E − share·survivors", toHouse, r.fee);
      const houseAfterSettle = (await tokenBalance(pre.houseToken)) ?? 0n;
      check(checks, "house vault delta = fee", toHouse, houseAfterSettle - houseBefore, false);

      await Promise.all(
        players.map((p) =>
          send(txs, `${p.label}: royale_claim`, [
            getRoyaleClaimInstruction({ room, playerAccount: p.account }),
          ]),
        ),
      );
      const afterClaim = await Promise.all(
        players.map(
          async (p) =>
            (await fetchPlayerAccount(rpc, p.account, { commitment: "confirmed" })).data.balance,
        ),
      );
      check(
        checks,
        "internal balances after claims (winner = share, others 0)",
        players.map((_, i) => (i === 0 ? share : 0n)),
        afterClaim,
      );
      await send(txs, "close_room", [
        getCloseRoomInstruction({ room, rentPayer: keys.authority.address }),
      ]);
      check(
        checks,
        "Room closed",
        null,
        (await rpc.getAccountInfo(room, { commitment: "confirmed" }).send()).value,
      );
      const cashed = [];
      for (const p of players) cashed.push(await cashOut(txs, p, pre.mint, pre.poolToken));
      check(
        checks,
        "wallet tUSDC after withdraw",
        players.map((_, i) => (i === 0 ? share : 0n)),
        cashed.map((c) => c.walletAfterWithdraw),
      );
      const relayerAfter = await sol(keys.relayer.address);
      const authorityAfter = await sol(keys.authority.address);
      check(
        checks,
        "authority SOL unchanged (room rent returned)",
        authorityBefore,
        authorityAfter,
        false,
      );
      summary.pot = { players: nPlayers, entry, feeBps: settings.feeBps, pot, fee, share, toHouse };
      summary.balances = {
        players: players.map((p, i) => ({
          player: i,
          minted: p.minted,
          entry,
          afterClaim: afterClaim[i],
          netTusdc: (afterClaim[i] as bigint) - entry,
        })),
        houseVault: { before: houseBefore, after: houseAfterSettle },
        relayerLamports: {
          before: relayerBefore,
          after: relayerAfter,
          spent: relayerBefore - relayerAfter,
        },
        authorityLamports: { before: authorityBefore, after: authorityAfter },
      };
    } catch (e) {
      throw new SmokeError(`royale: ${errMsg(e)}`, summary, { cause: e });
    } finally {
      await closeDb();
    }
    return finish(summary, checks);
  }

  function finish(summary: Record<string, unknown>, checks: Check[]) {
    const failed = checks.filter((c) => c.strict && !c.ok);
    const txs = summary.txs as TxRecord[];
    summary.ok = failed.length === 0;
    summary.cuByTx = Object.fromEntries(txs.map((t) => [t.label, t.computeUnits]));
    if (failed.length)
      throw new SmokeError(
        `${summary.mode}: ${failed.length} check(s) failed: ${failed.map((c) => c.name).join("; ")}`,
        summary,
      );
    return summary;
  }

  return {
    rpc,
    cluster,
    send,
    quick,
    royale,
    quickEstimate,
    royaleEstimate,
    checkFunds,
    close: closeDb,
  };
}

const bitCount = (m: number) => {
  let n = 0;
  for (let x = m >>> 0; x; x &= x - 1) n++;
  return n;
};

/** Human summary of the estimates, printed before anything is sent. */
export function describeEstimates(estimates: Estimate[]) {
  const sol = (l: bigint) => `${(Number(l) / 1e9).toFixed(6)} SOL`;
  const lines = ["cost estimate (devnet):"];
  for (const e of estimates) {
    lines.push(
      `  ${e.mode}: ${e.transactions} txs, ${e.signatures} signatures = ${sol(e.feesLamports)} fees (relayer); rent locked during the run and returned at its end: relayer ${sol(e.rentLockedLamports.relayer)}, authority ${sol(e.rentLockedLamports.authority)}; tUSDC minted ${formatTusdc(e.tusdcMinted)} (burned at the end)`,
    );
    for (const n of e.notes) lines.push(`    ${n}`);
  }
  const fees = estimates.reduce((s, e) => s + e.feesLamports, 0n);
  lines.push(`  total fees ${sol(fees)}; draws and room rounds may retry, so allow a little more`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// CLI

async function cli(argv: string[]) {
  const [mode, ...rest] = argv;
  const usage = "usage: node scripts/devnet-smoke.ts quick|royale|all [--dry-run]";
  if (mode !== "quick" && mode !== "royale" && mode !== "all") throw new Error(usage);
  const env = process.env;
  if (!env.DATABASE_URL)
    throw new Error("DATABASE_URL is not set (the card set leaves are read from it)");
  const rpcUrl = env.BEAGLY_RPC ?? "https://api.devnet.solana.com";
  const keys: SmokeKeys = {
    relayer: await loadSigner(env.BEAGLY_RELAYER ?? "~/.config/beagly/relayer.json"),
    authority: await loadSigner(env.BEAGLY_AUTHORITY ?? "~/.config/beagly/authority.json"),
    faucet: await loadSigner(env.BEAGLY_FAUCET ?? "~/.config/beagly/faucet.json"),
  };
  const int = (v: string | undefined, name: string) => {
    if (v === undefined) return undefined;
    if (!/^\d+$/.test(v)) throw new Error(`${name} must be a non-negative integer`);
    return Number(v);
  };
  const smoke = createSmoke(
    {
      rpcUrl,
      wsUrl: env.BEAGLY_WS,
      databaseUrl: env.DATABASE_URL,
      dbSchema: env.BEAGLY_DB_SCHEMA,
      quickSetId: int(env.BEAGLY_QUICK_SET, "BEAGLY_QUICK_SET"),
      royaleSetId: int(env.BEAGLY_ROYALE_SET, "BEAGLY_ROYALE_SET"),
      royalePlayers: int(env.BEAGLY_ROYALE_PLAYERS, "BEAGLY_ROYALE_PLAYERS"),
      royaleEntry: env.BEAGLY_ROYALE_ENTRY ? parseTusdc(env.BEAGLY_ROYALE_ENTRY) : undefined,
      royaleLeadSecs: int(env.BEAGLY_ROYALE_LEAD_SECS, "BEAGLY_ROYALE_LEAD_SECS"),
      rpcIntervalMs: int(env.BEAGLY_RPC_INTERVAL_MS, "BEAGLY_RPC_INTERVAL_MS"),
    },
    keys,
  );
  const out: Record<string, unknown> = {
    rpc: rpcUrl,
    keys: {
      relayer: keys.relayer.address,
      authority: keys.authority.address,
      faucet: keys.faucet.address,
    },
  };
  const print = () => console.log(json(out));
  try {
    out.genesisHash = await smoke.cluster();
    console.error(
      `devnet-smoke ${mode} on ${rpcUrl}; relayer ${keys.relayer.address}, authority ${keys.authority.address}, faucet ${keys.faucet.address}`,
    );
    const modes = mode === "all" ? (["quick", "royale"] as const) : ([mode] as const);
    const estimates: Estimate[] = [];
    for (const m of modes)
      estimates.push(m === "quick" ? await smoke.quickEstimate() : await smoke.royaleEstimate());
    out.estimate = estimates;
    console.error(describeEstimates(estimates));
    out.funds = await smoke.checkFunds(estimates);
    if (rest.includes("--dry-run")) {
      out.dryRun = true;
      console.error("dry run: nothing sent");
      print();
      return;
    }
    for (const m of modes) out[m] = m === "quick" ? await smoke.quick() : await smoke.royale();
    out.ok = true;
    print();
  } catch (e) {
    if (e instanceof SmokeError) {
      const m = (e.summary as { mode?: string }).mode ?? "error";
      out[m] = e.summary;
    }
    out.ok = false;
    out.error = errMsg(e);
    print();
    throw e;
  } finally {
    await smoke.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    await cli(process.argv.slice(2));
    process.exit(0);
  } catch (e) {
    console.error(`\nFAILED: ${errMsg(e)}`);
    process.exit(1);
  }
}
