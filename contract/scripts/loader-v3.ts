// Deploys or upgrades the program through the upgradeable loader (loader-v3) with @solana/kit.
//
// Why this exists: devnet only accepts SBPFv3 binaries, and solana-cli 3.0.x cannot parse an SBPFv3
// ELF ("Failed to parse ELF file: invalid file header"), even with --skip-feature-verify. No Agave 4.x
// CLI is published for macOS. The cluster still verifies the ELF when the loader deploys it.
//
// The program stays upgradeable: this script never makes it final.
//
//   node scripts/loader-v3.ts deploy   <so> [--max-len N]
//   node scripts/loader-v3.ts upgrade  <so>
//
// Env: BEAGLY_RPC (default devnet), BEAGLY_WS, BEAGLY_DEPLOYER (fee payer and upgrade authority,
// default ~/.config/beagly/deployer.json), BEAGLY_PROGRAM_KEYPAIR (deploy only, default
// target/deploy/beagly-keypair.json).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressEncoder,
  getProgramDerivedAddress,
  getSignatureFromTransaction,
  type Instruction,
  type KeyPairSigner,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import {
  getDeployWithMaxDataLenInstruction,
  getExtendProgramInstruction,
  getInitializeBufferInstruction,
  getUpgradeInstruction,
  getWriteInstruction,
  LOADER_V3_PROGRAM_ADDRESS,
} from "@solana-program/loader-v3";
import { getCreateAccountInstruction } from "@solana-program/system";

const BUFFER_HEADER = 37; // enum tag u32 + Option<Pubkey>
const PROGRAMDATA_HEADER = 45; // enum tag u32 + slot u64 + Option<Pubkey>
const LOADER_V3 = address("BPFLoaderUpgradeab1e11111111111111111111111");
const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const PROGRAM_SIZE = 36; // enum tag u32 + programdata address
const CHUNK = 900; // bytes per Write; keeps the transaction under 1,232 bytes
// Public devnet RPC rate-limits (429); raise BEAGLY_PARALLEL on a private RPC.
const PARALLEL = Number(process.env.BEAGLY_PARALLEL ?? 4);
const MIN_EXTEND = 10_240; // the loader refuses smaller extensions

const RPC = process.env.BEAGLY_RPC ?? "https://api.devnet.solana.com";
const WS = process.env.BEAGLY_WS ?? RPC.replace(/^http/, "ws");
const rpc = createSolanaRpc(RPC);
const rpcSubscriptions = createSolanaRpcSubscriptions(WS);
const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });

const expand = (p: string) => p.replace(/^~(?=\/)/, homedir());
const loadSigner = (path: string) =>
  createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(readFileSync(expand(path), "utf8"))));
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

// One blockhash shared by all writes, refreshed every 20 s, to keep request count low.
let cached: {
  at: number;
  value: Parameters<typeof setTransactionMessageLifetimeUsingBlockhash>[0];
} | null = null;
async function latestBlockhash() {
  if (!cached || Date.now() - cached.at > 20_000) {
    const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    cached = { at: Date.now(), value };
  }
  return cached.value;
}

async function send(payer: KeyPairSigner, ixs: Instruction[]) {
  const blockhash = await latestBlockhash();
  const tx = await signTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(payer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
    ),
  );
  await sendAndConfirm(tx as Parameters<typeof sendAndConfirm>[0], { commitment: "confirmed" });
  return getSignatureFromTransaction(tx);
}

async function sendWithRetry(payer: KeyPairSigner, ixs: Instruction[], tries = 10) {
  for (let i = 1; ; i++) {
    try {
      return await send(payer, ixs);
    } catch (e) {
      if (i >= tries) throw e;
      cached = null; // an expired blockhash is a common cause
      await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** i, 15_000)));
    }
  }
}

/**
 * ExtendProgramChecked (loader-v3 instruction 9): the plain ExtendProgram (6) is refused once the
 * cluster activates its replacement, and @solana-program/loader-v3 0.8.0 has no builder for it.
 * Accounts: program data (w), program (w), upgrade authority (s), System Program, payer (s, w).
 * The loader pays the extra rent from `payer` through a System Program CPI.
 */
function extendProgramChecked(
  programData: Address,
  program: Address,
  authority: KeyPairSigner,
  additionalBytes: number,
): Instruction {
  const data = new Uint8Array(8);
  const view = new DataView(data.buffer);
  view.setUint32(0, 9, true);
  view.setUint32(4, additionalBytes, true);
  return {
    programAddress: LOADER_V3,
    accounts: [
      { address: programData, role: AccountRole.WRITABLE },
      { address: program, role: AccountRole.WRITABLE },
      { address: authority.address, role: AccountRole.READONLY_SIGNER, signer: authority },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
      { address: authority.address, role: AccountRole.WRITABLE_SIGNER, signer: authority },
    ],
    data,
  } as Instruction;
}

/**
 * Clusters differ: a cluster with the replacement active refuses the plain ExtendProgram
 * ("superseded by ExtendProgramChecked"), and one without it refuses ExtendProgramChecked as
 * invalid instruction data (devnet, 13 Dec 2026). Try the checked form; on a refusal in
 * simulation (free, nothing lands) fall back to the plain form with the System Program passed.
 */
async function extendProgramData(
  programData: Address,
  program: Address,
  authority: KeyPairSigner,
  additionalBytes: number,
) {
  try {
    return await send(authority, [
      extendProgramChecked(programData, program, authority, additionalBytes),
    ]);
  } catch (e) {
    const text = JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? `${v}` : v));
    if (!/invalid instruction data/i.test(text)) {
      // Anything else (an expired blockhash, "extended in this block already") is transient.
      return sendWithRetry(authority, [
        extendProgramChecked(programData, program, authority, additionalBytes),
      ]);
    }
    console.log("ExtendProgramChecked not active on this cluster; using ExtendProgram");
  }
  return sendWithRetry(authority, [
    getExtendProgramInstruction({
      programDataAccount: programData,
      programAccount: program,
      // The loader pays the extra rent through a System Program CPI, so the account must be passed.
      systemProgram: SYSTEM_PROGRAM,
      payer: authority,
      additionalBytes,
    }),
  ]);
}

async function rent(space: number) {
  return rpc.getMinimumBalanceForRentExemption(BigInt(space)).send();
}

async function accountData(address: Address) {
  const { value } = await rpc.getAccountInfo(address, { encoding: "base64" }).send();
  return value ? Uint8Array.from(Buffer.from(value.data[0], "base64")) : null;
}

/**
 * Writes `so` into a loader buffer owned by `authority` and checks the bytes onchain. With
 * `existing` (BEAGLY_BUFFER) it resumes a buffer left by an interrupted run: only chunks that
 * differ onchain are sent again, so a rate-limited run never has to start over.
 */
async function writeBuffer(
  payer: KeyPairSigner,
  authority: KeyPairSigner,
  so: Uint8Array,
  existing?: Address,
) {
  const space = BUFFER_HEADER + so.length;
  let buffer: Address;
  if (existing) {
    const data = await accountData(existing);
    if (!data || data.length !== space) throw new Error(`buffer ${existing} missing or wrong size`);
    buffer = existing;
  } else {
    const kp = await generateKeyPairSigner();
    await sendWithRetry(payer, [
      getCreateAccountInstruction({
        payer,
        newAccount: kp,
        lamports: await rent(space),
        space,
        programAddress: LOADER_V3_PROGRAM_ADDRESS,
      }),
      getInitializeBufferInstruction({
        sourceAccount: kp.address,
        bufferAuthority: authority.address,
      }),
    ]);
    buffer = kp.address;
  }
  console.log(`buffer ${buffer} (${space} bytes); resume with BEAGLY_BUFFER=${buffer}`);

  for (let round = 1; round <= 10; round++) {
    const onchain = (await accountData(buffer))?.subarray(BUFFER_HEADER);
    if (!onchain) throw new Error(`buffer ${buffer} not found`);
    const todo: number[] = [];
    for (let o = 0; o < so.length; o += CHUNK) {
      const want = so.subarray(o, o + CHUNK);
      if (Buffer.compare(Buffer.from(onchain.subarray(o, o + want.length)), Buffer.from(want)))
        todo.push(o);
    }
    if (todo.length === 0) break;
    console.log(`  round ${round}: ${todo.length} chunks to write`);
    let done = 0;
    const queue = [...todo];
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        for (let o = queue.shift(); o !== undefined; o = queue.shift()) {
          try {
            await sendWithRetry(payer, [
              getWriteInstruction({
                bufferAccount: buffer,
                bufferAuthority: authority,
                offset: o,
                bytes: so.subarray(o, o + CHUNK),
              }),
            ]);
          } catch {
            // left for the next round, which re-reads the buffer
          }
          if (++done % 100 === 0) console.log(`  wrote ${done}/${todo.length}`);
        }
      }),
    );
  }

  const written = (await accountData(buffer))?.subarray(BUFFER_HEADER);
  if (!written || sha256(written) !== sha256(so))
    throw new Error(`buffer bytes differ from the binary; rerun with BEAGLY_BUFFER=${buffer}`);
  return buffer;
}

async function programDataAddress(program: Address) {
  const [pda] = await getProgramDerivedAddress({
    programAddress: LOADER_V3_PROGRAM_ADDRESS,
    seeds: [getAddressEncoder().encode(program)],
  });
  return pda;
}

async function verify(program: Address, so: Uint8Array) {
  const data = await accountData(await programDataAddress(program));
  if (!data) throw new Error("program data account not found");
  const deployed = data.subarray(PROGRAMDATA_HEADER, PROGRAMDATA_HEADER + so.length);
  const ok = sha256(deployed) === sha256(so);
  console.log(
    `deployed sha256 ${sha256(deployed)} ${ok ? "matches" : "DIFFERS FROM"} the local binary`,
  );
  if (!ok) process.exitCode = 1;
}

async function main() {
  const [cmd, soPath, ...rest] = process.argv.slice(2);
  if ((cmd !== "deploy" && cmd !== "upgrade") || !soPath) {
    console.error("usage: node scripts/loader-v3.ts deploy|upgrade <so> [--max-len N]");
    process.exit(2);
  }
  const so = Uint8Array.from(readFileSync(soPath));
  const deployer = await loadSigner(
    process.env.BEAGLY_DEPLOYER ?? "~/.config/beagly/deployer.json",
  );
  console.log(`${cmd} ${soPath} (${so.length} bytes, sha256 ${sha256(so)}) on ${RPC}`);
  console.log(`payer and upgrade authority ${deployer.address}`);

  if (cmd === "deploy") {
    const programKp = await loadSigner(
      process.env.BEAGLY_PROGRAM_KEYPAIR ?? "target/deploy/beagly-keypair.json",
    );
    if (await accountData(programKp.address))
      throw new Error(`${programKp.address} already exists; use upgrade`);
    const i = rest.indexOf("--max-len");
    const maxLen = i >= 0 ? Number(rest[i + 1]) : so.length;
    const buffer = await writeBuffer(
      deployer,
      deployer,
      so,
      process.env.BEAGLY_BUFFER as Address | undefined,
    );
    const sig = await sendWithRetry(deployer, [
      getCreateAccountInstruction({
        payer: deployer,
        newAccount: programKp,
        lamports: await rent(PROGRAM_SIZE),
        space: PROGRAM_SIZE,
        programAddress: LOADER_V3_PROGRAM_ADDRESS,
      }),
      getDeployWithMaxDataLenInstruction({
        payerAccount: deployer,
        programDataAccount: await programDataAddress(programKp.address),
        programAccount: programKp.address,
        bufferAccount: buffer,
        authority: deployer,
        maxDataLen: maxLen,
      }),
    ]);
    console.log(`deployed ${programKp.address}, tx ${sig}`);
    await verify(programKp.address, so);
    return;
  }

  const program = (process.env.BEAGLY_PROGRAM_ID ??
    "96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm") as Address;
  const programData = await programDataAddress(program);
  const current = await accountData(programData);
  if (!current) throw new Error(`program ${program} not found`);
  const authority = current[12] === 1 ? current.subarray(13, 45) : null;
  if (
    !authority ||
    Buffer.compare(
      Buffer.from(authority),
      Buffer.from(getAddressEncoder().encode(deployer.address)),
    )
  )
    throw new Error("the deployer is not this program's upgrade authority");
  const capacity = current.length - PROGRAMDATA_HEADER;
  if (so.length > capacity) {
    const additionalBytes = Math.max(so.length - capacity, MIN_EXTEND);
    await extendProgramData(programData, program, deployer, additionalBytes);
    console.log(`extended program data by ${additionalBytes} bytes`);
  }
  const buffer = await writeBuffer(
    deployer,
    deployer,
    so,
    process.env.BEAGLY_BUFFER as Address | undefined,
  );
  const sig = await sendWithRetry(deployer, [
    getUpgradeInstruction({
      programDataAccount: programData,
      programAccount: program,
      bufferAccount: buffer,
      spillAccount: deployer.address,
      authority: deployer,
    }),
  ]);
  console.log(`upgraded ${program}, tx ${sig}`);
  await verify(program, so);
}

await main();
