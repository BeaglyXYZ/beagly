// End-to-end harness: an embedded Surfpool surfnet (offline, local) running the built program,
// driven through the Codama client and @solana/kit exactly as the backend and app will.
import { fileURLToPath } from "node:url";
import {
  BEAGLY_PROGRAM_ADDRESS,
  type CardSetKind,
  type ConfigParamsArgs,
  createSessionKey,
  findCardSetPda,
  findConfigPda,
  findHouseTokenPda,
  findPlayerAccountPda,
  findPoolTokenPda,
  getAddAdminInstructionAsync,
  getDepositWithSessionInstructions,
  getFundHouseInstructionAsync,
  getInitConfigInstructionAsync,
  getPublishCardSetInstructionAsync,
  sessionExpiry,
} from "@beagly/client";
import { cardMetaHash, leafHash, merkleTree, type Outcome } from "@beagly/shared";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressDecoder,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  type Instruction,
  isSolanaError,
  type KeyPairSigner,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type TransactionSigner,
} from "@solana/kit";
import { Surfnet } from "@solana/surfpool";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  fetchToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";

export const USDC = 1_000_000n;
const SO_PATH = fileURLToPath(new URL("../target/deploy/beagly.so", import.meta.url));
const CLOCK = address("SysvarC1ock11111111111111111111111111111111");
const SOL = 1_000_000_000;

export const DEFAULT_PARAMS: ConfigParamsArgs = {
  houseEdgeBps: 300,
  maxLiabilityBps: 100,
  quickDailyLimit: 500n * USDC,
  quickRevealTimeoutSecs: 300n,
  quickDealTtlSecs: 7_200n,
};

export interface Sent {
  signature: string;
  computeUnits: number;
  size: number;
}

export type Env = Awaited<ReturnType<typeof startEnv>>;

/**
 * Boots a surfnet, deploys `target/deploy/beagly.so` and creates the test USDC mint.
 * `deploy: false` leaves the program out (a test deploys it itself).
 */
export async function startEnv({ deploy = true }: { deploy?: boolean } = {}) {
  const surfnet = Surfnet.start();
  if (deploy) surfnet.deploy({ programId: BEAGLY_PROGRAM_ADDRESS, soPath: SO_PATH });
  const rpc = createSolanaRpc(surfnet.rpcUrl);
  const rpcSubscriptions = createSolanaRpcSubscriptions(surfnet.wsUrl);
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });

  const send = async (instructions: Instruction[], feePayer: TransactionSigner): Promise<Sent> => {
    const { value: blockhash } = await rpc.getLatestBlockhash().send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(feePayer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(instructions, m),
    );
    const tx = await signTransactionMessageWithSigners(message);
    await sendAndConfirm(tx as Parameters<typeof sendAndConfirm>[0], {
      commitment: "confirmed",
    });
    const signature = getSignatureFromTransaction(tx);
    const info = await rpc
      .getTransaction(signature, {
        commitment: "confirmed",
        encoding: "json",
        maxSupportedTransactionVersion: 0,
      })
      .send();
    const size = getBase64Encoder().encode(getBase64EncodedWireTransaction(tx)).length;
    return { signature, computeUnits: Number(info?.meta?.computeUnitsConsumed ?? -1), size };
  };

  const wallet = async (sol = 10): Promise<KeyPairSigner> => {
    const s = await generateKeyPairSigner();
    surfnet.fundSol(s.address, sol * SOL);
    return s;
  };

  const clock = async () => {
    const acc = await rpc.getAccountInfo(CLOCK, { encoding: "base64" }).send();
    const data = Buffer.from(acc.value?.data[0] ?? "", "base64");
    return { slot: data.readBigUInt64LE(0), unixTimestamp: data.readBigInt64LE(32) };
  };

  /** Moves the clock forward by `secs` (Surfpool time travel; slots jump with it). */
  const advanceTime = async (secs: number) => {
    const now = (await clock()).unixTimestamp;
    surfnet.timeTravelToTimestamp((Number(now) + secs) * 1000);
  };

  /** Produces new slots so a draw's seed slot hash lands in SlotHashes. */
  const advanceSlots = async (n: number) => {
    const { slot } = await clock();
    surfnet.timeTravelToSlot(Number(slot) + n);
  };

  const authority = await wallet(100);
  const relayer = await wallet(100);

  // The program's upgrade authority must sign init_config. Surfpool deploys with a placeholder
  // authority, so point it at our authority key (ProgramData bytes 13..45, option tag at 12).
  let programData: Address = address("11111111111111111111111111111111");
  if (deploy) {
    const program = await rpc.getAccountInfo(BEAGLY_PROGRAM_ADDRESS, { encoding: "base64" }).send();
    programData = getAddressDecoder().decode(
      Buffer.from(program.value?.data[0] ?? "", "base64").subarray(4, 36),
    );
    const pd = await rpc.getAccountInfo(programData, { encoding: "base64" }).send();
    if (!pd.value) throw new Error("program data missing");
    const pdBytes = Buffer.from(pd.value.data[0], "base64");
    pdBytes[12] = 1;
    pdBytes.set(getAddressEncoder().encode(authority.address), 13);
    surfnet.setAccount(
      programData,
      Number(pd.value.lamports),
      new Uint8Array(pdBytes),
      pd.value.owner,
    );
  }

  // Test USDC: 6 decimals, minted by the authority.
  const mintSigner = await generateKeyPairSigner();
  const mintSpace = getMintSize();
  const mintRent = await rpc.getMinimumBalanceForRentExemption(BigInt(mintSpace)).send();
  await send(
    [
      getCreateAccountInstruction({
        payer: authority,
        newAccount: mintSigner,
        lamports: mintRent,
        space: mintSpace,
        programAddress: TOKEN_PROGRAM_ADDRESS,
      }),
      getInitializeMint2Instruction({
        mint: mintSigner.address,
        decimals: 6,
        mintAuthority: authority.address,
      }),
    ],
    authority,
  );
  const mint = mintSigner.address;

  /** Associated token account of `owner`, created and topped up with `amount` test USDC. */
  const usdcAccount = async (owner: Address, amount = 0n): Promise<Address> => {
    const [ata] = await findAssociatedTokenPda({
      owner,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const ixs: Instruction[] = [
      await getCreateAssociatedTokenIdempotentInstructionAsync({ payer: authority, owner, mint }),
    ];
    if (amount > 0n) {
      ixs.push(getMintToInstruction({ mint, token: ata, mintAuthority: authority, amount }));
    }
    await send(ixs, authority);
    return ata;
  };
  const tokenBalance = async (account: Address) => (await fetchToken(rpc, account)).data.amount;

  const [config] = await findConfigPda();
  const [poolToken] = await findPoolTokenPda();
  const [houseToken] = await findHouseTokenPda();

  return {
    surfnet,
    rpc,
    send,
    wallet,
    clock,
    advanceTime,
    advanceSlots,
    authority,
    relayer,
    programData,
    mint,
    usdcAccount,
    tokenBalance,
    config,
    poolToken,
    houseToken,
    stop: () => surfnet.stop(),
  };
}

/** Expects `p` to fail with Beagly error `code` (a `BEAGLY_ERROR__*` constant). */
export async function expectProgramError(p: Promise<unknown>, code: number): Promise<void> {
  try {
    await p;
  } catch (e) {
    let cur: unknown = e;
    while (cur) {
      if (isSolanaError(cur) && typeof cur.context === "object" && cur.context) {
        const ctx = cur.context as { code?: unknown };
        if (ctx.code === code) return;
      }
      cur = (cur as { cause?: unknown }).cause;
    }
    throw new Error(`expected program error ${code}, got: ${String(e)}`, { cause: e });
  }
  throw new Error(`expected program error ${code}, but the transaction succeeded`);
}

/** A card set built like the backend will: real hash scheme, synthetic card metadata. */
export interface TestSet {
  setId: number;
  depth: number;
  outcomes: Outcome[];
  metas: Uint8Array[];
  salts: Uint8Array[];
  root: Uint8Array;
  pRugBps: number;
  reveal: (leaf: number) => {
    leafIndex: number;
    outcome: Outcome;
    metaHash: Uint8Array;
    salt: Uint8Array;
    proof: Uint8Array[];
  };
}

export function testSet(setId: number, outcomes: Outcome[], depth: number): TestSet {
  const metas = outcomes.map((_, i) => {
    const mint = new Uint8Array(32);
    new DataView(mint.buffer).setUint32(0, i, true);
    return cardMetaHash(mint, new Uint8Array(32).fill(2), new Uint8Array(32).fill(3), 1);
  });
  const salts = outcomes.map(() => crypto.getRandomValues(new Uint8Array(32)));
  const leaves = outcomes.map((o, i) => leafHash(setId, i, o, metas[i]!, salts[i]!));
  const tree = merkleTree(leaves, depth);
  const rugs = outcomes.filter((o) => o === 1).length;
  return {
    setId,
    depth,
    outcomes,
    metas,
    salts,
    root: tree.root,
    pRugBps: Math.floor((rugs * 10_000) / outcomes.length),
    reveal: (leaf) => ({
      leafIndex: leaf,
      outcome: outcomes[leaf]!,
      metaHash: metas[leaf]!,
      salt: salts[leaf]!,
      proof: tree.proof(leaf),
    }),
  };
}

/** `n` cards, the first `rugs` of a deterministic shuffle are RUG. */
export function testSetWithRugs(setId: number, n: number, rugs: number, depth: number): TestSet {
  const outcomes: Outcome[] = Array.from({ length: n }, (_, i) => ((i * 7919) % n < rugs ? 1 : 0));
  return testSet(setId, outcomes, depth);
}

/** init_config (upgrade authority), one extra admin, funded house vault. */
export async function bootstrap(env: Env, houseFunds = 1_000n * USDC) {
  await env.send(
    [
      await getInitConfigInstructionAsync({
        authority: env.authority,
        mint: env.mint,
        programData: env.programData,
        relayer: env.relayer.address,
        params: DEFAULT_PARAMS,
      }),
    ],
    env.authority,
  );
  const admin = await env.wallet();
  await env.send(
    [await getAddAdminInstructionAsync({ authority: env.authority, admin: admin.address })],
    env.authority,
  );
  const adminToken = await env.usdcAccount(admin.address, houseFunds);
  await env.send(
    [
      await getFundHouseInstructionAsync({
        admin,
        mint: env.mint,
        adminToken,
        houseToken: env.houseToken,
        amount: houseFunds,
      }),
    ],
    admin,
  );
  return { admin };
}

export async function publish(
  env: Env,
  admin: TransactionSigner,
  set: TestSet,
  kind: CardSetKind,
  stake = 0n,
) {
  const [cardSet] = await findCardSetPda(set.setId);
  await env.send(
    [
      await getPublishCardSetInstructionAsync({
        admin,
        cardSet,
        setId: set.setId,
        kind,
        merkleRoot: set.root,
        leafCount: set.outcomes.length,
        depth: set.depth,
        pRugBps: set.pRugBps,
        ruleVersion: 1,
        stake,
      }),
    ],
    admin,
  );
  return cardSet;
}

export interface Player {
  owner: KeyPairSigner;
  session: KeyPairSigner;
  account: Address;
  ownerToken: Address;
}

/**
 * A player whose wallet holds `walletUsdc`, then deposits `deposit` and registers a session key
 * (limit `limit`, 1 hour) in ONE transaction: the wallet signs once, the relayer pays.
 */
export async function newPlayer(
  env: Env,
  walletUsdc: bigint,
  deposit: bigint,
  limit: bigint,
): Promise<Player & { sent: Sent }> {
  // The owner holds no SOL: the relayer pays fees and the player account's rent.
  const owner = await generateKeyPairSigner();
  const ownerToken = await env.usdcAccount(owner.address, walletUsdc);
  const { signer: session } = await createSessionKey();
  const now = (await env.clock()).unixTimestamp;
  const ixs = await getDepositWithSessionInstructions({
    owner,
    payer: env.relayer,
    mint: env.mint,
    ownerToken,
    amount: deposit,
    sessionKey: session.address,
    expiry: sessionExpiry(now, 1),
    limit,
  });
  const sent = await env.send(ixs, env.relayer);
  const [account] = await findPlayerAccountPda({ owner: owner.address });
  return { owner, session, account, ownerToken, sent };
}
