// Initializes the deployed Beagly program on devnet: test USDC mint, Config, Battle Royale settings,
// house vault funding and card set publishing. Every subcommand reads onchain state first and only
// sends what is missing, so it can be re-run (or resumed after an interruption) at no cost.
//
//   node scripts/devnet-init.ts mint
//   node scripts/devnet-init.ts init
//   node scripts/devnet-init.ts fund-house <tUSDC>             # target house balance, tops up the gap
//   node scripts/devnet-init.ts publish-set <set_id> [--stake <tUSDC>] [--any-rule]
//   node scripts/devnet-init.ts set-mint-authority <address>  # hand tUSDC minting to the faucet key
//   node scripts/devnet-init.ts status                          # JSON
//
// Env:
//   BEAGLY_RPC          RPC URL (default devnet); BEAGLY_WS defaults to the RPC URL with ws(s)://
//   BEAGLY_DEPLOYER     upgrade authority and fee payer (default ~/.config/beagly/deployer.json)
//   BEAGLY_AUTHORITY    Config authority, admin, tUSDC mint authority (default ~/.config/beagly/authority.json)
//   BEAGLY_RELAYER      relayer keypair, only its address is used (default ~/.config/beagly/relayer.json)
//   BEAGLY_MINTER       tUSDC mint authority once it moved off the authority key (fund-house mints
//                       with it; default ~/.config/beagly/faucet.json when that file exists)
//   BEAGLY_TUSDC_MINT   reuse this mint instead of the script's own (6 decimals, classic SPL Token)
//   BEAGLY_STATE_FILE   local record of what was sent (default contract/.devnet-state.json, gitignored)
//   BEAGLY_RPC_INTERVAL_MS  minimum gap between RPC requests (default 150; public devnet rate-limits)
//   DATABASE_URL        Postgres with the card sets (publish-set only); BEAGLY_DB_SCHEMA (default dataset)
//
// Spends devnet SOL. Run it only with Axel's approval. Keys are read by path and never printed.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BEAGLY_PROGRAM_ADDRESS,
  CARD_SET_DISCRIMINATOR,
  type CardSet,
  CardSetKind,
  type ConfigParamsArgs,
  fetchMaybeConfig,
  fetchMaybeHouseVault,
  fetchMaybeRoyaleSettings,
  findCardSetPda,
  findConfigPda,
  findHousePda,
  findHouseTokenPda,
  findRoyaleSettingsPda,
  getAddAdminInstructionAsync,
  getCardSetDecoder,
  getFundHouseInstructionAsync,
  getInitConfigInstructionAsync,
  getPublishCardSetInstructionAsync,
  getSetRelayerInstructionAsync,
  getSetRoyaleSettingsInstructionAsync,
  getTransferAuthorityInstructionAsync,
  type RoyaleParamsArgs,
} from "@beagly/client";
import { leafHash, merkleTree, type Outcome, rootFromProof } from "@beagly/shared";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Base58EncodedBytes,
  createAddressWithSeed,
  createDefaultRpcTransport,
  createKeyPairSignerFromBytes,
  createSolanaRpcFromTransport,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  estimateAndSetResourceLimitsFactory,
  estimateResourceLimitsFactory,
  fillTransactionMessageProvisoryResourceLimits,
  getAddressDecoder,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  type Instruction,
  isSolanaError,
  type KeyPairSigner,
  pipe,
  type RpcTransport,
  SOLANA_ERROR__BLOCK_HEIGHT_EXCEEDED,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { getCreateAccountWithSeedInstruction } from "@solana-program/system";
import {
  AuthorityType,
  fetchMaybeMint,
  fetchMaybeToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  getSetAuthorityInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import postgres from "postgres";

// ---------------------------------------------------------------------------------------------
// Defaults. Each one names the document it comes from; values marked "operational" are not set by
// any doc and were chosen here (all of them can be changed later with update_config,
// set_royale_settings or set_card_set_stake, without a program upgrade).

export const TUSDC_DECIMALS = 6; // docs/design/game-modes.md: tUSDC, a devnet USDC mock
export const TUSDC = 10n ** BigInt(TUSDC_DECIMALS);
/** Seed of the script's tUSDC mint: `createAccountWithSeed(base = authority)`, so re-runs find it. */
export const TUSDC_MINT_SEED = "beagly-tusdc-v1";

/** Quick parameters (game-modes.md §1 and §4). */
export const QUICK_PARAMS: ConfigParamsArgs = {
  houseEdgeBps: 300, // §1: h = 3%
  maxLiabilityBps: 100, // §1: profit of one prediction ≤ 1% of the free vault
  quickDailyLimit: 500n * TUSDC, // §1: 500 tUSDC per player per day
  quickRevealTimeoutSecs: 300n, // §4 "T minutes", value operational (5 min, as the e2e harness)
  quickDealTtlSecs: 7_200n, // §1 deal_ttl, value operational (2 h, as the e2e harness)
};

/** Battle Royale settings (game-modes.md §2). */
export const ROYALE_PARAMS: RoyaleParamsArgs = {
  pickTimeSecs: 15n, // §2: pick_time 15 s
  revealTimeSecs: 15n, // operational: reveal window = pick window
  roundsMax: 10, // §2: rounds_max 10
  allowedEntries: [1n * TUSDC, 5n * TUSDC, 10n * TUSDC, 0n], // §2 example entry 5; 1 and 10 operational
  maxPlayers: 16, // §2: 2–16 players, the program maximum
  feeBps: 200, // §2: f = 2%
  minLeadSecs: 0n, // operational: a room may start right away
  maxLeadSecs: 86_400n, // operational: rooms are scheduled at most 24 h ahead
  stuckTimeoutSecs: 300n, // operational: ≥ pick + reveal + 60 s (program rule)
};

/** Rule every card set uses (backend/CLAUDE.md "RUG/RUN rule", decided 12 Dec: R6v1, 7 days). */
export const CARD_SET_RULE = "R6v1";

/** Fixed stake per Quick card (game-modes.md §1 "Stake tetap per kartu": "misal 1 tUSDC"). */
export const DEFAULT_QUICK_STAKE = 1n * TUSDC;

const BPS = 10_000;
const MAX_DEPTH = 14; // contract/programs/beagly/src/state/card_set.rs
const MAX_LEAVES = 1 << MAX_DEPTH;
const MIN_P_RUG_BPS = 500;
const MAX_P_RUG_BPS = 9_500;
export const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const LOADER_V3 = address("BPFLoaderUpgradeab1e11111111111111111111111");

// ---------------------------------------------------------------------------------------------

export interface Keys {
  /** Upgrade authority of the program; signs init_config and pays every fee. */
  deployer: KeyPairSigner;
  /** Config authority after init, admin, mint authority of the script's tUSDC. */
  authority: KeyPairSigner;
  relayer: Address;
  /** tUSDC mint authority when it is not the authority key (the backend faucet key, issue #57). */
  minter?: KeyPairSigner;
}

export interface Options {
  rpcUrl: string;
  wsUrl?: string;
  statePath: string;
  /** Reuse an existing mint (BEAGLY_TUSDC_MINT). */
  mint?: Address;
  databaseUrl?: string;
  dbSchema?: string;
  rpcIntervalMs?: number;
  log?: (line: string) => void;
}

interface SetRecord {
  tx: string | null;
  root: string;
  kind: string;
  leafCount: number;
  depth: number;
  pRugBps: number;
  ruleVersion: number;
  stake: string;
  recordedAt: string;
}

interface ClusterState {
  rpc: string;
  programId: string;
  mint?: string;
  /** Set by set-mint-authority (the faucet key's address). */
  mintAuthority?: string;
  txs: Record<string, string>;
  sets: Record<string, SetRecord>;
}

type StateFile = Record<string, ClusterState>;

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unhex = (s: string) => {
  if (!/^[0-9a-f]{64}$/.test(s)) throw new Error(`not a 32-byte hex value: ${s.slice(0, 80)}`);
  return new Uint8Array(Buffer.from(s, "hex"));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Parses a tUSDC amount ("1000", "2.5") into base units. */
export function parseTusdc(s: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(s.trim());
  if (!m) throw new Error(`not a tUSDC amount: ${s}`);
  return BigInt(m[1] as string) * TUSDC + BigInt((m[2] ?? "").padEnd(TUSDC_DECIMALS, "0"));
}
export const formatTusdc = (v: bigint) =>
  `${v / TUSDC}.${(v % TUSDC).toString().padStart(TUSDC_DECIMALS, "0")}`;

/** `floor(n_rug × 10_000 / leaf_count)`, the same rounding the e2e harness uses. */
export const pRugBps = (nRug: number, leafCount: number) => Math.floor((nRug * BPS) / leafCount);

const KINDS: Record<string, CardSetKind> = {
  practice: CardSetKind.Practice,
  quick: CardSetKind.Quick,
  royale: CardSetKind.Royale,
};

/** Walks a SolanaError cause chain for a rate limit, a network failure or an expired blockhash. */
export function isTransient(e: unknown): boolean {
  for (let cur: unknown = e; cur; cur = (cur as { cause?: unknown }).cause) {
    if (isSolanaError(cur, SOLANA_ERROR__BLOCK_HEIGHT_EXCEEDED)) return true;
    if (isSolanaError(cur, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR)) {
      const status = (cur.context as { statusCode?: number }).statusCode ?? 0;
      return status === 429 || status >= 500;
    }
    const msg = cur instanceof Error ? cur.message : String(cur);
    if (/fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|429|Too Many Requests/i.test(msg))
      return true;
  }
  return false;
}

/** RPC transport that spaces requests out and retries HTTP 429 / 5xx with backoff. */
export function throttledTransport(url: string, intervalMs: number): RpcTransport {
  const base = createDefaultRpcTransport({ url });
  let next = 0;
  return (async (config: Parameters<RpcTransport>[0]) => {
    for (let attempt = 1; ; attempt++) {
      const now = Date.now();
      const wait = Math.max(0, next - now);
      next = Math.max(now, next) + intervalMs;
      if (wait) await sleep(wait);
      try {
        return await base(config);
      } catch (e) {
        if (attempt >= 8 || !isTransient(e)) throw e;
        await sleep(Math.min(500 * 2 ** attempt, 15_000));
      }
    }
  }) as RpcTransport;
}

/** JSON with bigints as strings and byte arrays as hex. */
export const json = (v: unknown) =>
  JSON.stringify(
    v,
    (_, x) =>
      typeof x === "bigint"
        ? x.toString()
        : x instanceof Uint8Array
          ? Buffer.from(x).toString("hex")
          : x,
    2,
  );

export function createDevnetInit(opts: Options, keys: Keys) {
  const log = opts.log ?? ((l: string) => console.log(l));
  const rpc = createSolanaRpcFromTransport(
    throttledTransport(opts.rpcUrl, opts.rpcIntervalMs ?? 150),
  );
  const rpcSubscriptions = createSolanaRpcSubscriptions(
    opts.wsUrl ?? opts.rpcUrl.replace(/^http/, "ws"),
  );
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });
  const estimate = estimateResourceLimitsFactory({ rpc });
  // 10% headroom on both measured limits: an account written between simulation and landing
  // (e.g. a token balance) must not push the transaction over its loaded-data limit.
  const estimateAndSet = estimateAndSetResourceLimitsFactory((async (m, c) => {
    const r = await estimate(m, c);
    return {
      computeUnitLimit: Math.min(1_400_000, Math.ceil(r.computeUnitLimit * 1.1) + 1_000),
      loadedAccountsDataSizeLimit: Math.ceil((r.loadedAccountsDataSizeLimit ?? 0) * 1.1) + 4_096,
    };
  }) as typeof estimate);

  // ---- local state (what was sent; the chain stays the source of truth) ----

  let clusterKey: string | null = null;
  const cluster = async () => {
    clusterKey ??= await rpc.getGenesisHash().send();
    return clusterKey;
  };
  const readState = (): StateFile =>
    existsSync(opts.statePath) ? JSON.parse(readFileSync(opts.statePath, "utf8")) : {};
  const updateState = async (f: (s: ClusterState) => void) => {
    const all = readState();
    const key = await cluster();
    if (!all[key])
      all[key] = { rpc: opts.rpcUrl, programId: BEAGLY_PROGRAM_ADDRESS, txs: {}, sets: {} };
    const s = all[key];
    f(s);
    writeFileSync(opts.statePath, `${json(all)}\n`);
  };
  const clusterState = async () => readState()[await cluster()];

  // ---- sending ----

  /**
   * Builds a v1 message, measures its compute and loaded-data limits by simulation, signs it,
   * simulates the signed transaction (logs printed on failure) and only then sends it.
   */
  async function sendTx(label: string, ixs: Instruction[]): Promise<string> {
    if ((await cluster()) === MAINNET_GENESIS)
      throw new Error(
        "refusing to send: this RPC is Solana mainnet; the script is for devnet/localnet",
      );
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const message = await estimateAndSet(
      pipe(
        createTransactionMessage({ version: 1 }),
        (m) => setTransactionMessageFeePayerSigner(keys.deployer, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
        (m) => appendTransactionMessageInstructions(ixs, m),
        (m) => fillTransactionMessageProvisoryResourceLimits(m),
      ),
      { commitment: "confirmed" },
    );
    const tx = await signTransactionMessageWithSigners(message);
    const sim = await rpc
      .simulateTransaction(getBase64EncodedWireTransaction(tx), {
        encoding: "base64",
        commitment: "confirmed",
        sigVerify: true,
      })
      .send();
    if (sim.value.err) {
      throw new Error(
        `${label}: simulation failed: ${json(sim.value.err)}\n${(sim.value.logs ?? []).join("\n")}`,
      );
    }
    await sendAndConfirm(tx as Parameters<typeof sendAndConfirm>[0], { commitment: "confirmed" });
    const sig = getSignatureFromTransaction(tx);
    log(`  sent ${label}: ${sig}`);
    await updateState((s) => {
      s.txs[label] = sig;
    });
    return sig;
  }

  /**
   * One idempotent step: skipped when `done()` already holds; otherwise sent, and on a transient
   * failure (rate limit, expired blockhash) the state is read again before any retry, so a
   * transaction that landed without its confirmation is never sent twice.
   */
  async function step(
    label: string,
    done: () => Promise<boolean>,
    build: () => Promise<Instruction[]>,
  ): Promise<string | null> {
    for (let attempt = 1; ; attempt++) {
      if (await done()) {
        log(`  skip ${label}: already done`);
        return null;
      }
      try {
        return await sendTx(label, await build());
      } catch (e) {
        if (attempt >= 5 || !isTransient(e)) throw e;
        log(`  retry ${label} (${attempt}): ${e instanceof Error ? e.message : String(e)}`);
        await sleep(2_000 * attempt);
      }
    }
  }

  // ---- reads ----

  const configPda = findConfigPda();
  const config = async () => {
    const c = await fetchMaybeConfig(rpc, (await configPda)[0]);
    if (c.exists && c.programAddress !== BEAGLY_PROGRAM_ADDRESS)
      throw new Error(`Config ${c.address} is not owned by the Beagly program`);
    return c;
  };

  async function upgradeAuthority(): Promise<Address | null> {
    const program = await rpc.getAccountInfo(BEAGLY_PROGRAM_ADDRESS, { encoding: "base64" }).send();
    if (!program.value)
      throw new Error(`program ${BEAGLY_PROGRAM_ADDRESS} not found on this cluster`);
    if (program.value.owner !== LOADER_V3) throw new Error("program is not owned by loader-v3");
    const pdAddr = getAddressDecoder().decode(
      Buffer.from(program.value.data[0], "base64").subarray(4, 36),
    );
    const pd = await rpc.getAccountInfo(pdAddr, { encoding: "base64" }).send();
    const bytes = Buffer.from(pd.value?.data[0] ?? "", "base64");
    return bytes[12] === 1 ? getAddressDecoder().decode(bytes.subarray(13, 45)) : null;
  }

  async function programDataAddress(): Promise<Address> {
    const program = await rpc.getAccountInfo(BEAGLY_PROGRAM_ADDRESS, { encoding: "base64" }).send();
    if (!program.value) throw new Error(`program ${BEAGLY_PROGRAM_ADDRESS} not found`);
    return getAddressDecoder().decode(Buffer.from(program.value.data[0], "base64").subarray(4, 36));
  }

  const ownMintAddress = () =>
    createAddressWithSeed({
      baseAddress: keys.authority.address,
      seed: TUSDC_MINT_SEED,
      programAddress: TOKEN_PROGRAM_ADDRESS,
    });

  /** BEAGLY_TUSDC_MINT, else the mint already in Config, else the script's seed-derived mint. */
  async function mintAddress(): Promise<Address> {
    if (opts.mint) return opts.mint;
    const c = await config();
    if (c.exists) return c.data.mint;
    return ownMintAddress();
  }

  async function checkMint(mint: Address) {
    const m = await fetchMaybeMint(rpc, mint);
    if (!m.exists) return null;
    if (m.programAddress !== TOKEN_PROGRAM_ADDRESS)
      throw new Error(`mint ${mint} is not an SPL Token mint`);
    if (m.data.decimals !== TUSDC_DECIMALS)
      throw new Error(`mint ${mint} has ${m.data.decimals} decimals, expected ${TUSDC_DECIMALS}`);
    return m;
  }

  // ---- subcommands ----

  async function mint() {
    log("mint: test USDC (tUSDC), 6 decimals, mint authority = authority key");
    const address_ = await mintAddress();
    let tx: string | null = null;
    if (opts.mint || address_ !== (await ownMintAddress())) {
      if (!(await checkMint(address_))) throw new Error(`mint ${address_} does not exist`);
      log(`  skip create: reusing tUSDC mint ${address_}`);
    } else {
      tx = await step(
        "create tUSDC mint",
        async () => (await checkMint(address_)) !== null,
        async () => {
          const space = getMintSize();
          return [
            getCreateAccountWithSeedInstruction({
              payer: keys.deployer,
              newAccount: address_,
              baseAccount: keys.authority,
              base: keys.authority.address,
              seed: TUSDC_MINT_SEED,
              amount: await rpc.getMinimumBalanceForRentExemption(BigInt(space)).send(),
              space,
              programAddress: TOKEN_PROGRAM_ADDRESS,
            }),
            getInitializeMint2Instruction({
              mint: address_,
              decimals: TUSDC_DECIMALS,
              mintAuthority: keys.authority.address,
            }),
          ];
        },
      );
    }
    const m = await checkMint(address_);
    if (
      m &&
      (m.data.mintAuthority.__option !== "Some" ||
        m.data.mintAuthority.value !== keys.authority.address)
    )
      log(
        `  note: the authority key is not the mint authority of ${address_}; fund-house mints with BEAGLY_MINTER`,
      );
    await updateState((s) => {
      s.mint = address_;
    });
    log(`  tUSDC mint ${address_}`);
    return { mint: address_, tx };
  }

  async function init() {
    log("init: Config (authority, admin, relayer, Quick params) and Battle Royale settings");
    const mintAddr = await mintAddress();
    if (!(await checkMint(mintAddr)))
      throw new Error(`mint ${mintAddr} not found; run \`mint\` first`);
    const txs: string[] = [];
    const push = (s: string | null) => s && txs.push(s);

    let c = await config();
    if (!c.exists) {
      const ua = await upgradeAuthority();
      if (ua !== keys.deployer.address)
        throw new Error(
          `the deployer ${keys.deployer.address} is not the program's upgrade authority (${ua ?? "none"}); init_config would be rejected`,
        );
      // One transaction: init_config makes the deployer the Config authority, so it adds the
      // authority key as admin and hands Config.authority to it before anyone else can act.
      push(
        await step(
          "init_config + add_admin + transfer_authority",
          async () => (await config()).exists,
          async () => [
            await getInitConfigInstructionAsync({
              authority: keys.deployer,
              mint: mintAddr,
              programData: await programDataAddress(),
              relayer: keys.relayer,
              params: QUICK_PARAMS,
            }),
            await getAddAdminInstructionAsync({
              authority: keys.deployer,
              admin: keys.authority.address,
            }),
            await getTransferAuthorityInstructionAsync({
              authority: keys.deployer,
              newAuthority: keys.authority.address,
            }),
          ],
        ),
      );
      c = await config();
      if (!c.exists) throw new Error("config missing after init_config");
    } else {
      log(`  skip init_config: Config exists (authority ${c.data.authority})`);
    }

    // Resume a Config left half-way (initialized elsewhere, still owned by the deployer).
    const listed = (cfg: typeof c) =>
      cfg.exists && cfg.data.admins.slice(0, cfg.data.adminCount).includes(keys.authority.address);
    if (c.data.authority === keys.deployer.address) {
      push(
        await step(
          "add_admin",
          async () => listed(await config()),
          async () => [
            await getAddAdminInstructionAsync({
              authority: keys.deployer,
              admin: keys.authority.address,
            }),
          ],
        ),
      );
      push(
        await step(
          "transfer_authority",
          async () => {
            const x = await config();
            return x.exists && x.data.authority === keys.authority.address;
          },
          async () => [
            await getTransferAuthorityInstructionAsync({
              authority: keys.deployer,
              newAuthority: keys.authority.address,
            }),
          ],
        ),
      );
      c = await config();
    }
    if (!c.exists) throw new Error("config missing");
    if (c.data.authority !== keys.authority.address)
      throw new Error(
        `Config.authority is ${c.data.authority}, not the authority key ${keys.authority.address}`,
      );
    if (c.data.mint !== mintAddr) throw new Error(`Config.mint is ${c.data.mint}, not ${mintAddr}`);
    if (c.data.relayer !== keys.relayer)
      log(
        `  note: Config.relayer is ${c.data.relayer}, not ${keys.relayer} (set_relayer changes it)`,
      );
    if (json(c.data.params) !== json(normalizeConfigParams(QUICK_PARAMS)))
      log(
        `  note: Config params differ from the defaults (left as they are): ${json(c.data.params)}`,
      );

    const [royalePda] = await findRoyaleSettingsPda();
    push(
      await step(
        "set_royale_settings",
        async () => (await fetchMaybeRoyaleSettings(rpc, royalePda)).exists,
        async () => [
          await getSetRoyaleSettingsInstructionAsync({
            admin: keys.authority,
            params: ROYALE_PARAMS,
          }),
        ],
      ),
    );
    const rs = await fetchMaybeRoyaleSettings(rpc, royalePda);
    if (rs.exists && json(rs.data.params) !== json(normalizeRoyaleParams(ROYALE_PARAMS)))
      log(
        `  note: Royale settings differ from the defaults (left as they are): ${json(rs.data.params)}`,
      );
    return { txs };
  }

  /** The key that can mint tUSDC now: the authority key, or `keys.minter` once it was handed over. */
  async function minterFor(mint: Address): Promise<KeyPairSigner> {
    const m = await checkMint(mint);
    if (!m) throw new Error(`mint ${mint} does not exist`);
    const current = m.data.mintAuthority.__option === "Some" ? m.data.mintAuthority.value : null;
    if (current === keys.authority.address) return keys.authority;
    if (keys.minter && current === keys.minter.address) return keys.minter;
    throw new Error(
      `cannot mint tUSDC: its mint authority is ${current ?? "none"}; set BEAGLY_MINTER to that key`,
    );
  }

  /**
   * Hands tUSDC minting from the authority key to `to` (the backend faucet key). Only the mint
   * authority moves; the freeze authority (none) and Config are untouched. Re-running with the same
   * address is a no-op; any other current authority is refused.
   */
  /**
   * SPL SetAuthority(MintTokens) on tUSDC to `to`. Signed by whichever key holds it now: the
   * authority key (first hand-over) or `keys.minter` (`BEAGLY_MINTER`, rotating the faucet key, e.g.
   * to a key generated on the backend server). Any other current authority is refused.
   */
  async function setMintAuthority(to: Address) {
    const mint_ = await mintAddress();
    log(`set-mint-authority: tUSDC ${mint_} mint authority -> ${to}`);
    const current = async () => {
      const m = await checkMint(mint_);
      if (!m) throw new Error(`mint ${mint_} does not exist`);
      return m.data.mintAuthority.__option === "Some" ? m.data.mintAuthority.value : null;
    };
    const now = await current();
    const holders = [keys.authority, ...(keys.minter ? [keys.minter] : [])];
    const owner = holders.find((k) => k.address === now);
    if (now !== to && !owner)
      throw new Error(
        `mint authority is ${now ?? "none"}, held by neither the authority key ${keys.authority.address}` +
          ` nor BEAGLY_MINTER${keys.minter ? ` ${keys.minter.address}` : " (not set)"}; refusing`,
      );
    const tx = await step(
      "set tUSDC mint authority",
      async () => (await current()) === to,
      async () => [
        getSetAuthorityInstruction({
          owned: mint_,
          owner: owner as KeyPairSigner,
          authorityType: AuthorityType.MintTokens,
          newAuthority: to,
        }),
      ],
    );
    await updateState((s) => {
      s.mintAuthority = to;
    });
    log(`  tUSDC mint authority ${await current()}`);
    return { tx, mintAuthority: to };
  }

  /** `set_relayer`: Config.relayer -> `to`, signed by the Config authority. */
  async function setRelayer(to: Address) {
    log(`set-relayer: Config.relayer -> ${to}`);
    const c = await config();
    if (!c.exists) throw new Error("Config not initialized; run `init` first");
    if (c.data.authority !== keys.authority.address)
      throw new Error(
        `Config.authority is ${c.data.authority}, not the authority key ${keys.authority.address}; refusing`,
      );
    const tx = await step(
      "set_relayer",
      async () => {
        const now = await config();
        return now.exists && now.data.relayer === to;
      },
      async () => [await getSetRelayerInstructionAsync({ authority: keys.authority, relayer: to })],
    );
    const after = await config();
    log(`  Config.relayer ${after.exists ? after.data.relayer : "?"}`);
    return { tx, relayer: to };
  }

  async function addAdmin(who: Address) {
    log(`add-admin: ${who}`);
    const c = await config();
    if (!c.exists) throw new Error("Config not initialized; run `init` first");
    if (c.data.authority !== keys.authority.address)
      throw new Error(
        `Config.authority is ${c.data.authority}, not the authority key ${keys.authority.address}; refusing`,
      );
    const listed = async () => {
      const now = await config();
      return now.exists && now.data.admins.slice(0, now.data.adminCount).includes(who);
    };
    const tx = await step("add_admin", listed, async () => [
      await getAddAdminInstructionAsync({ authority: keys.authority, admin: who }),
    ]);
    const after = await config();
    const admins = after.exists ? after.data.admins.slice(0, after.data.adminCount) : [];
    log(`  admins ${admins.join(", ")}`);
    return { tx, admins };
  }

  async function fundHouse(target: bigint) {
    if (target <= 0n) throw new Error("fund-house needs a positive tUSDC amount");
    log(`fund-house: house vault to at least ${formatTusdc(target)} tUSDC`);
    const c = await config();
    if (!c.exists) throw new Error("Config not initialized; run `init` first");
    const houseToken = (await findHouseTokenPda())[0];
    const balance = async () => {
      const t = await fetchMaybeToken(rpc, houseToken);
      return t.exists ? t.data.amount : 0n;
    };
    const before = await balance();
    const [ata] = await findAssociatedTokenPda({
      owner: keys.authority.address,
      mint: c.data.mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const tx = await step(
      "mint tUSDC + fund_house",
      async () => (await balance()) >= target,
      async () => {
        const gap = target - (await balance());
        const held = await fetchMaybeToken(rpc, ata);
        const have = held.exists ? held.data.amount : 0n;
        const ixs: Instruction[] = [
          await getCreateAssociatedTokenIdempotentInstructionAsync({
            payer: keys.deployer,
            owner: keys.authority.address,
            mint: c.data.mint,
          }),
        ];
        if (have < gap)
          ixs.push(
            getMintToInstruction({
              mint: c.data.mint,
              token: ata,
              mintAuthority: await minterFor(c.data.mint),
              amount: gap - have,
            }),
          );
        ixs.push(
          await getFundHouseInstructionAsync({
            admin: keys.authority,
            mint: c.data.mint,
            adminToken: ata,
            houseToken,
            amount: gap,
          }),
        );
        log(
          `  funding ${formatTusdc(gap)} tUSDC (minting ${formatTusdc(have < gap ? gap - have : 0n)})`,
        );
        return ixs;
      },
    );
    const after = await balance();
    log(`  house vault ${formatTusdc(before)} -> ${formatTusdc(after)} tUSDC`);
    return { tx, before, after };
  }

  /** Reads one set in a read-only transaction and checks every leaf, proof and count. */
  async function readSet(setId: number) {
    if (!opts.databaseUrl) throw new Error("DATABASE_URL is not set");
    const schema = opts.dbSchema ?? "dataset";
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error(`invalid schema name: ${schema}`);
    const sql = postgres(opts.databaseUrl, {
      max: 1,
      onnotice: () => {},
      connection: { search_path: schema, application_name: "beagly-devnet-init" },
    });
    try {
      const { set, leaves } = await sql.begin("read only", async (tx) => {
        const [set] = await tx`
          SELECT set_id, kind, rule_version, rule_code, leaf_count, depth, n_rug, n_run, merkle_root,
            published_tx
          FROM card_sets WHERE set_id = ${setId}`;
        const leaves = await tx`
          SELECT leaf_index, outcome, meta_hash, salt, leaf_hash, proof
          FROM card_set_leaves WHERE set_id = ${setId} ORDER BY leaf_index`;
        return { set, leaves };
      });
      if (!set) throw new Error(`set ${setId} not found in ${schema}.card_sets`);
      const n = Number(set.leaf_count);
      const depth = Number(set.depth);
      const kind = KINDS[String(set.kind)];
      if (kind === undefined) throw new Error(`set ${setId}: unknown kind ${set.kind}`);
      if (n < 1 || n > MAX_LEAVES || depth > MAX_DEPTH || 2 ** depth < n)
        throw new Error(`set ${setId}: ${n} leaves at depth ${depth} do not fit the program`);
      if (leaves.length !== n)
        throw new Error(`set ${setId}: leaf_count ${n} but ${leaves.length} leaves stored`);
      const rule = Number(set.rule_code);
      if (!Number.isInteger(rule) || rule < 0 || rule > 0xffff)
        throw new Error(`set ${setId}: rule_code ${set.rule_code} is not a u16`);
      const hashes: Uint8Array[] = [];
      let nRug = 0;
      for (const [i, l] of leaves.entries()) {
        if (Number(l.leaf_index) !== i) throw new Error(`set ${setId}: leaf ${i} missing`);
        const outcome = Number(l.outcome) as Outcome;
        if (outcome !== 0 && outcome !== 1) throw new Error(`set ${setId}: leaf ${i} bad outcome`);
        nRug += outcome;
        const h = leafHash(setId, i, outcome, unhex(l.meta_hash), unhex(l.salt));
        if (hex(h) !== l.leaf_hash)
          throw new Error(`set ${setId}: leaf ${i} hash does not match its outcome, meta and salt`);
        hashes.push(h);
      }
      if (nRug !== Number(set.n_rug) || n - nRug !== Number(set.n_run))
        throw new Error(
          `set ${setId}: n_rug/n_run ${set.n_rug}/${set.n_run} but the leaves hold ${nRug}/${n - nRug}`,
        );
      const root = merkleTree(hashes, depth).root;
      if (hex(root) !== set.merkle_root)
        throw new Error(
          `set ${setId}: merkle_root ${set.merkle_root} differs from the root of its leaves ${hex(root)}`,
        );
      for (const [i, l] of leaves.entries()) {
        const proof = (l.proof as string[]).map(unhex);
        if (
          proof.length !== depth ||
          hex(rootFromProof(hashes[i] as Uint8Array, i, proof)) !== set.merkle_root
        )
          throw new Error(`set ${setId}: stored proof of leaf ${i} does not reach the root`);
      }
      return {
        setId,
        kind,
        kindName: String(set.kind),
        ruleName: String(set.rule_version),
        root,
        leafCount: n,
        depth,
        nRug,
        ruleVersion: rule,
      };
    } finally {
      await sql.end();
    }
  }

  async function publishSet(setId: number, stakeFlag?: bigint, anyRule = false) {
    if (!Number.isInteger(setId) || setId < 0 || setId > 0xffffffff)
      throw new Error(`set id must be a u32: ${setId}`);
    log(`publish-set ${setId}`);
    const s = await readSet(setId);
    if (s.ruleName !== CARD_SET_RULE && !anyRule)
      throw new Error(
        `set ${setId} uses rule ${s.ruleName}; card sets use ${CARD_SET_RULE} (backend/CLAUDE.md). A published root is permanent for its set id; pass --any-rule to publish it anyway`,
      );
    if (s.kind !== CardSetKind.Quick && stakeFlag !== undefined)
      throw new Error(`--stake applies to Quick sets only; set ${setId} is ${s.kindName}`);
    const stake = s.kind === CardSetKind.Quick ? (stakeFlag ?? DEFAULT_QUICK_STAKE) : 0n;
    if (s.kind === CardSetKind.Quick && stake <= 0n) throw new Error("a Quick stake must be > 0");
    const pRug = pRugBps(s.nRug, s.leafCount);
    if (s.kind === CardSetKind.Quick && (pRug < MIN_P_RUG_BPS || pRug > MAX_P_RUG_BPS))
      throw new Error(
        `set ${setId}: p_rug ${pRug} bps is outside ${MIN_P_RUG_BPS}..${MAX_P_RUG_BPS}`,
      );
    const c = await config();
    if (!c.exists) throw new Error("Config not initialized; run `init` first");
    const [cardSet] = await findCardSetPda(setId);
    const onchain = async () => {
      const a = await rpc.getAccountInfo(cardSet, { encoding: "base64" }).send();
      if (!a.value) return null;
      if (a.value.owner !== BEAGLY_PROGRAM_ADDRESS)
        throw new Error(`${cardSet} not owned by Beagly`);
      return getCardSetDecoder().decode(Buffer.from(a.value.data[0], "base64"));
    };
    const want = {
      kind: s.kind,
      merkleRoot: hex(s.root),
      leafCount: s.leafCount,
      depth: s.depth,
      pRugBps: pRug,
      ruleVersion: s.ruleVersion,
    };
    const matches = (cs: CardSet) => {
      const got = {
        kind: cs.kind,
        merkleRoot: hex(Uint8Array.from(cs.merkleRoot)),
        leafCount: cs.leafCount,
        depth: cs.depth,
        pRugBps: cs.pRugBps,
        ruleVersion: cs.ruleVersion,
      };
      if (json(got) !== json(want))
        throw new Error(
          `set ${setId} is already published with different values: onchain ${json(got)}, database ${json(want)}`,
        );
      return true;
    };
    const tx = await step(
      `publish_card_set ${setId}`,
      async () => {
        const cs = await onchain();
        return cs !== null && matches(cs);
      },
      async () => [
        await getPublishCardSetInstructionAsync({
          admin: keys.authority,
          cardSet,
          setId,
          kind: s.kind,
          merkleRoot: s.root,
          leafCount: s.leafCount,
          depth: s.depth,
          pRugBps: pRug,
          ruleVersion: s.ruleVersion,
          stake,
        }),
      ],
    );
    const cs = await onchain();
    if (!cs || !matches(cs)) throw new Error(`set ${setId} missing after publish`);
    const prev = (await clusterState())?.sets[String(setId)];
    const record: SetRecord = {
      tx: tx ?? prev?.tx ?? null,
      root: hex(s.root),
      kind: s.kindName,
      leafCount: s.leafCount,
      depth: s.depth,
      pRugBps: pRug,
      ruleVersion: s.ruleVersion,
      stake: cs.stake.toString(),
      recordedAt: prev?.recordedAt ?? new Date().toISOString(),
    };
    await updateState((st) => {
      st.sets[String(setId)] = record;
    });
    if (cs.stake !== stake)
      log(`  note: onchain stake ${formatTusdc(cs.stake)} differs (set_card_set_stake changes it)`);
    log(
      `  set ${setId} (${s.kindName}, ${s.leafCount} cards, depth ${s.depth}, p_rug ${pRug} bps, rule ${s.ruleVersion}, stake ${formatTusdc(cs.stake)}) at ${cardSet}`,
    );
    if (record.tx)
      log(
        `  later, once the data collection is done: UPDATE ${opts.dbSchema ?? "dataset"}.card_sets SET published_tx = '${record.tx}' WHERE set_id = ${setId};`,
      );
    return { tx, cardSet, record };
  }

  async function status() {
    const c = await config();
    const mintAddr = await mintAddress();
    const m = await fetchMaybeMint(rpc, mintAddr);
    const [royalePda] = await findRoyaleSettingsPda();
    const rs = await fetchMaybeRoyaleSettings(rpc, royalePda);
    const house = await fetchMaybeHouseVault(rpc, (await findHousePda())[0]);
    const houseTokenAddr = (await findHouseTokenPda())[0];
    const ht = await fetchMaybeToken(rpc, houseTokenAddr);
    const accounts = await rpc
      .getProgramAccounts(BEAGLY_PROGRAM_ADDRESS, {
        encoding: "base64",
        filters: [
          {
            memcmp: {
              offset: 0n,
              bytes: getBase58Decoder().decode(CARD_SET_DISCRIMINATOR) as Base58EncodedBytes,
              encoding: "base58",
            },
          },
        ],
      })
      .send();
    const recorded = (await clusterState())?.sets ?? {};
    const cardSets = accounts
      .map((a) => ({
        address: a.pubkey,
        data: getCardSetDecoder().decode(Buffer.from(a.account.data[0], "base64")),
      }))
      .sort((a, b) => a.data.setId - b.data.setId)
      .map(({ address: addr, data: d }) => ({
        setId: d.setId,
        address: addr,
        kind: CardSetKind[d.kind],
        merkleRoot: hex(Uint8Array.from(d.merkleRoot)),
        leafCount: d.leafCount,
        depth: d.depth,
        pRugBps: d.pRugBps,
        ruleVersion: d.ruleVersion,
        stake: d.stake,
        usedCount: d.usedCount,
        publishedTx: recorded[String(d.setId)]?.tx ?? null,
      }));
    const sol = async (a: Address) => (await rpc.getBalance(a).send()).value;
    const out = {
      rpc: opts.rpcUrl,
      genesisHash: await cluster(),
      programId: BEAGLY_PROGRAM_ADDRESS,
      upgradeAuthority: await upgradeAuthority(),
      keys: {
        deployer: { address: keys.deployer.address, lamports: await sol(keys.deployer.address) },
        authority: { address: keys.authority.address, lamports: await sol(keys.authority.address) },
        relayer: { address: keys.relayer, lamports: await sol(keys.relayer) },
      },
      mint: m.exists
        ? {
            address: mintAddr,
            decimals: m.data.decimals,
            supply: m.data.supply,
            mintAuthority:
              m.data.mintAuthority.__option === "Some" ? m.data.mintAuthority.value : null,
          }
        : null,
      config: c.exists
        ? {
            address: c.address,
            authority: c.data.authority,
            relayer: c.data.relayer,
            mint: c.data.mint,
            admins: c.data.admins.slice(0, c.data.adminCount),
            params: c.data.params,
            paused: c.data.paused,
          }
        : null,
      royaleSettings: rs.exists ? rs.data.params : null,
      house:
        house.exists && ht.exists
          ? {
              tokenAccount: houseTokenAddr,
              balance: ht.data.amount,
              reservedLiability: house.data.reservedLiability,
              totalFunded: house.data.totalFunded,
              totalWithdrawn: house.data.totalWithdrawn,
              predictions: house.data.predictions,
            }
          : null,
      cardSets,
    };
    return out;
  }

  return {
    rpc,
    mint,
    init,
    fundHouse,
    setMintAuthority,
    setRelayer,
    addAdmin,
    publishSet,
    status,
    readSet,
    mintAddress,
  };
}

/** The decoded Config params use bigint for every u64/i64; the defaults may use numbers. */
function normalizeConfigParams(p: ConfigParamsArgs) {
  return {
    houseEdgeBps: p.houseEdgeBps,
    maxLiabilityBps: p.maxLiabilityBps,
    quickDailyLimit: BigInt(p.quickDailyLimit),
    quickRevealTimeoutSecs: BigInt(p.quickRevealTimeoutSecs),
    quickDealTtlSecs: BigInt(p.quickDealTtlSecs),
  };
}
function normalizeRoyaleParams(p: RoyaleParamsArgs) {
  return {
    pickTimeSecs: BigInt(p.pickTimeSecs),
    revealTimeSecs: BigInt(p.revealTimeSecs),
    roundsMax: p.roundsMax,
    allowedEntries: p.allowedEntries.map((e) => BigInt(e)),
    maxPlayers: p.maxPlayers,
    feeBps: p.feeBps,
    minLeadSecs: BigInt(p.minLeadSecs),
    maxLeadSecs: BigInt(p.maxLeadSecs),
    stuckTimeoutSecs: BigInt(p.stuckTimeoutSecs),
  };
}

// ---------------------------------------------------------------------------------------------
// CLI

export const expand = (p: string) => p.replace(/^~(?=\/)/, homedir());
export const loadSigner = async (path: string) =>
  createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(expand(path), "utf8"))));

async function cli(argv: string[]) {
  const [cmd, ...rest] = argv;
  const usage =
    "usage: node scripts/devnet-init.ts mint | init | fund-house <tUSDC> | publish-set <set_id> [--stake <tUSDC>] [--any-rule] | set-mint-authority <address> | set-relayer <address> | add-admin <address> | status";
  if (!cmd) throw new Error(usage);
  const env = process.env;
  const rpcUrl = env.BEAGLY_RPC ?? "https://api.devnet.solana.com";
  const keys: Keys = {
    deployer: await loadSigner(env.BEAGLY_DEPLOYER ?? "~/.config/beagly/deployer.json"),
    authority: await loadSigner(env.BEAGLY_AUTHORITY ?? "~/.config/beagly/authority.json"),
    relayer: (await loadSigner(env.BEAGLY_RELAYER ?? "~/.config/beagly/relayer.json")).address,
  };
  const minterPath = env.BEAGLY_MINTER ?? "~/.config/beagly/faucet.json";
  if (env.BEAGLY_MINTER || existsSync(expand(minterPath)))
    keys.minter = await loadSigner(minterPath);
  const ops = createDevnetInit(
    {
      rpcUrl,
      wsUrl: env.BEAGLY_WS,
      statePath:
        env.BEAGLY_STATE_FILE ?? fileURLToPath(new URL("../.devnet-state.json", import.meta.url)),
      mint: env.BEAGLY_TUSDC_MINT ? address(env.BEAGLY_TUSDC_MINT) : undefined,
      databaseUrl: env.DATABASE_URL,
      dbSchema: env.BEAGLY_DB_SCHEMA,
      rpcIntervalMs: env.BEAGLY_RPC_INTERVAL_MS ? Number(env.BEAGLY_RPC_INTERVAL_MS) : undefined,
    },
    keys,
  );
  console.log(
    `${cmd} on ${rpcUrl}, program ${BEAGLY_PROGRAM_ADDRESS}; deployer ${keys.deployer.address}, authority ${keys.authority.address}, relayer ${keys.relayer}`,
  );
  switch (cmd) {
    case "mint":
      await ops.mint();
      break;
    case "init":
      await ops.init();
      break;
    case "fund-house": {
      if (!rest[0]) throw new Error(usage);
      await ops.fundHouse(parseTusdc(rest[0]));
      break;
    }
    case "publish-set": {
      if (!rest[0] || !/^\d+$/.test(rest[0])) throw new Error(usage);
      const i = rest.indexOf("--stake");
      const stake = i >= 0 ? parseTusdc(rest[i + 1] ?? "") : undefined;
      await ops.publishSet(Number(rest[0]), stake, rest.includes("--any-rule"));
      break;
    }
    case "set-mint-authority": {
      if (!rest[0]) throw new Error(usage);
      await ops.setMintAuthority(address(rest[0]));
      break;
    }
    case "set-relayer": {
      if (!rest[0]) throw new Error(usage);
      await ops.setRelayer(address(rest[0]));
      break;
    }
    case "add-admin": {
      if (!rest[0]) throw new Error(usage);
      await ops.addAdmin(address(rest[0]));
      break;
    }
    case "status": {
      const s = await ops.status();
      console.log(json(s));
      break;
    }
    default:
      throw new Error(usage);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    await cli(process.argv.slice(2));
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
