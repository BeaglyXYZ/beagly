import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  createSessionKey,
  fetchMaybePlayerAccount,
  fetchPlayerAccount,
  findPlayerAccountPda,
  getClosePlayerAccountInstruction,
  getDepositWithSessionInstructions,
  getWithdrawInstructionAsync,
  sessionExpiry,
} from "@beagly/client";
import type { ApiError, RelayDepositResponse } from "@beagly/shared";
import {
  type Address,
  createNoopSigner,
  generateKeyPairSigner,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { USDC } from "../../../contract/tests-e2e/harness.ts";
import {
  haveProgram,
  PROGRAM_SO,
  post,
  type RelayEnv,
  startRelayEnv,
  wireOf,
} from "./relay-env.ts";

const ROUTE = "/v1/relay/deposit";
const FUNDED = 100n * USDC;

describe("sponsored deposit on a surfnet running the Beagly program", {
  skip: haveProgram ? false : `no program binary at ${PROGRAM_SO}`,
}, () => {
  let r: RelayEnv;

  before(async () => {
    r = await startRelayEnv("deposit", {
      quickSize: 4,
      limits: {
        perIpPerMinute: 100,
        depositIpMaxPerDay: 3,
        depositWalletMaxPerDay: 2,
        depositMaxCreationsPerDay: 50,
      },
    });
  });
  after(async () => {
    await r?.close();
  });

  /** A wallet with no SOL whose ATA holds `usdc` (what the faucet leaves behind). */
  async function wallet(usdc = FUNDED): Promise<{ owner: KeyPairSigner; ata: Address }> {
    const owner = await generateKeyPairSigner();
    const ata = await r.env.usdcAccount(owner.address, usdc);
    return { owner, ata };
  }

  async function depositIxs(
    owner: KeyPairSigner,
    ownerToken: Address,
    amount = 10n * USDC,
  ): Promise<Instruction[]> {
    const { signer: session } = await createSessionKey();
    const now = (await r.env.clock()).unixTimestamp;
    return getDepositWithSessionInstructions({
      owner,
      payer: createNoopSigner(r.env.relayer.address),
      mint: r.env.mint,
      ownerToken,
      amount,
      sessionKey: session.address,
      expiry: sessionExpiry(now, 24),
      limit: amount,
    });
  }

  const send = async (ixs: Instruction[], ip?: string) =>
    post<RelayDepositResponse & ApiError>(r, ROUTE, await wireOf(r, ixs), ip);

  const solOf = async (a: Address) =>
    (await r.env.rpc.getBalance(a, { commitment: "confirmed" }).send()).value;

  test("a wallet with 0 SOL deposits and sets its session key; the relayer pays fee and rent", async () => {
    const { owner, ata } = await wallet();
    assert.equal(await solOf(owner.address), 0n);
    const ixs = await depositIxs(owner, ata);
    const res = await send(ixs);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.createdAccount, true);
    const [pda] = await findPlayerAccountPda({ owner: owner.address });
    assert.equal(res.body.playerAccount, pda);
    const acc = (await fetchPlayerAccount(r.env.rpc, pda, { commitment: "confirmed" })).data;
    assert.equal(acc.owner, owner.address);
    assert.equal(acc.rentPayer, r.env.relayer.address);
    assert.equal(acc.balance, 10n * USDC);
    assert.notEqual(acc.sessionKey, owner.address);
    assert.equal(await solOf(owner.address), 0n);
    assert.equal(await r.env.tokenBalance(ata), FUNDED - 10n * USDC);
    const [row] =
      await r.gs`SELECT status, creates_account FROM sponsored_deposits WHERE signature = ${res.body.signature}`;
    assert.deepEqual({ ...row }, { status: "confirmed", creates_account: true });
    const [player] = await r.gs`SELECT player_account FROM players WHERE wallet = ${owner.address}`;
    assert.equal(player?.player_account, pda);
  });

  test("refuses a smuggled instruction: a SOL transfer from the relayer or a withdraw", async () => {
    const { owner, ata } = await wallet();
    const ixs = await depositIxs(owner, ata);
    const steal = getTransferSolInstruction({
      source: createNoopSigner(r.env.relayer.address),
      destination: owner.address,
      amount: 1_000_000n,
    });
    const a = await send([...ixs, steal]);
    assert.equal(a.status, 403);
    assert.equal(a.body.error.code, "foreign_program");
    const withdraw = await getWithdrawInstructionAsync({
      owner,
      mint: r.env.mint,
      destination: ata,
      poolToken: r.env.poolToken,
      amount: 1n,
    });
    const b = await send([...ixs, withdraw]);
    assert.equal(b.status, 403);
    assert.equal(b.body.error.code, "unexpected_instruction");
    assert.equal(
      (
        await fetchMaybePlayerAccount(
          r.env.rpc,
          (
            await findPlayerAccountPda({ owner: owner.address })
          )[0],
        )
      ).exists,
      false,
    );
  });

  test("refuses another wallet's token account and the relayer as owner", async () => {
    const victim = await wallet();
    const attacker = await generateKeyPairSigner();
    const res = await send(await depositIxs(attacker, victim.ata));
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "unexpected_instruction");

    const asRelayer = await getDepositWithSessionInstructions({
      owner: createNoopSigner(r.env.relayer.address),
      payer: createNoopSigner(r.env.relayer.address),
      mint: r.env.mint,
      ownerToken: victim.ata,
      amount: 1n,
      sessionKey: attacker.address,
      expiry: sessionExpiry((await r.env.clock()).unixTimestamp, 1),
      limit: 1n,
    });
    const b = await send(asRelayer);
    assert.equal(b.status, 403);
    assert.equal(b.body.error.code, "unexpected_instruction");
  });

  test("refuses a wallet whose tUSDC account is empty or missing", async () => {
    const empty = await wallet(0n);
    const a = await send(await depositIxs(empty.owner, empty.ata, 1n));
    assert.equal(a.status, 403);
    assert.equal(a.body.error.code, "no_tusdc");

    const none = await generateKeyPairSigner();
    const [ata] = await findAssociatedTokenPda({
      owner: none.address,
      mint: r.env.mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const b = await send(await depositIxs(none, ata, 1n));
    assert.equal(b.status, 403);
    assert.equal(b.body.error.code, "no_tusdc");
    const rows =
      await r.gs`SELECT 1 FROM sponsored_deposits WHERE wallet IN (${empty.owner.address}, ${none.address})`;
    assert.equal(rows.length, 0);
  });

  test("parallel creations from one IP stop at the per-IP limit", async () => {
    const ip = "198.51.100.7";
    const wallets = await Promise.all(Array.from({ length: 6 }, () => wallet()));
    const txs = await Promise.all(wallets.map((w) => depositIxs(w.owner, w.ata)));
    const results = await Promise.all(txs.map((ixs) => send(ixs, ip)));
    const ok = results.filter((x) => x.status === 200);
    const limited = results.filter((x) => x.status === 429 && x.body.error.code === "ip_limit");
    assert.equal(ok.length, 3, JSON.stringify(results.map((x) => x.body)));
    assert.equal(limited.length, 3);
    const [n] =
      await r.gs`SELECT count(*)::int AS n FROM sponsored_deposits WHERE ip = ${ip} AND status <> 'failed'`;
    assert.equal(n?.n, 3);
  });

  test("a double submit from one wallet creates one account and shares the result", async () => {
    const { owner, ata } = await wallet();
    const [a, b] = await Promise.all([
      send(await depositIxs(owner, ata)),
      send(await depositIxs(owner, ata)),
    ]);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.deepEqual(b, a);
    const rows = await r.gs`SELECT 1 FROM sponsored_deposits WHERE wallet = ${owner.address}`;
    assert.equal(rows.length, 1);
  });

  test("one sponsored creation per wallet, ever; top-ups only up to the daily wallet limit", async () => {
    const { owner, ata } = await wallet();
    const first = await send(await depositIxs(owner, ata, 5n * USDC));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.createdAccount, true);

    // Withdraw everything and close: the rent goes back to the relayer.
    const [pda] = await findPlayerAccountPda({ owner: owner.address });
    const before = await solOf(r.env.relayer.address);
    await r.env.send(
      [
        await getWithdrawInstructionAsync({
          owner,
          mint: r.env.mint,
          destination: ata,
          poolToken: r.env.poolToken,
          amount: 5n * USDC,
        }),
        getClosePlayerAccountInstruction({
          owner,
          playerAccount: pda,
          rentPayer: r.env.relayer.address,
        }),
      ],
      r.env.relayer,
    );
    assert.ok((await solOf(r.env.relayer.address)) > before, "rent back to the relayer");

    const again = await send(await depositIxs(owner, ata, 5n * USDC));
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "already_sponsored");
    assert.equal((await fetchMaybePlayerAccount(r.env.rpc, pda)).exists, false);

    const other = await wallet();
    const created = await send(await depositIxs(other.owner, other.ata, USDC));
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const topUp = await send(await depositIxs(other.owner, other.ata, USDC));
    assert.equal(topUp.status, 200, JSON.stringify(topUp.body));
    assert.equal(topUp.body.createdAccount, false);
    const third = await send(await depositIxs(other.owner, other.ata, USDC));
    assert.equal(third.status, 429);
    assert.equal(third.body.error.code, "wallet_limit");
  });

  test("a deposit the program refuses is not counted against the wallet", async () => {
    const { owner, ata } = await wallet(USDC);
    const res = await send(await depositIxs(owner, ata, 2n * USDC));
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "simulation_failed");
    const [row] = await r.gs`SELECT status FROM sponsored_deposits WHERE wallet = ${owner.address}`;
    assert.equal(row?.status, "failed");
    const ok = await send(await depositIxs(owner, ata, USDC));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });
});
