import { fetchConfig, findConfigPda } from "@beagly/client";
import type { FaucetResponse, FaucetStatusResponse } from "@beagly/shared";
import {
  type Address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  isAddress,
  type KeyPairSigner,
  pipe,
  type Rpc,
  type SolanaRpcApi,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstructionAsync,
  getMintToInstruction,
  getTokenSize,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { type Context, Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { Sql } from "../data/db.ts";

export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const SOL_FAUCET = "https://faucet.solana.com";
const FEE_MARGIN = 20_000n;

export class FaucetError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly nextClaimAt?: number;
  constructor(status: ContentfulStatusCode, code: string, message: string, nextClaimAt?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.nextClaimAt = nextClaimAt;
  }
}

export interface FaucetDeps {
  rpc: Rpc<SolanaRpcApi>;
  faucet: KeyPairSigner;
  game: Sql;
  amount: bigint;
  cooldownSecs: number;
  ipMaxPerDay: number;
  devnetGenesis?: string;
  confirmTimeoutMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createFaucet(deps: FaucetDeps) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const log = deps.log ?? ((l: string) => console.log(l));
  const { rpc, game } = deps;
  const inflight = new Map<string, Promise<FaucetResponse>>();
  let cluster: Promise<{ devnet: boolean; mint: Address; ataRent: bigint }> | null = null;

  const clusterInfo = () => {
    cluster ??= (async () => {
      const genesis = await rpc.getGenesisHash().send();
      if (genesis !== (deps.devnetGenesis ?? DEVNET_GENESIS))
        return { devnet: false, mint: "" as Address, ataRent: 0n };
      const [config] = await findConfigPda();
      const { mint } = (await fetchConfig(rpc, config, { commitment: "confirmed" })).data;
      const ataRent = await rpc.getMinimumBalanceForRentExemption(BigInt(getTokenSize())).send();
      return { devnet: true, mint, ataRent };
    })().catch((e) => {
      cluster = null;
      throw e;
    });
    return cluster;
  };

  async function nextClaimAt(wallet: string): Promise<number | null> {
    const [row] = await game`
      SELECT max(created_at) AS last FROM faucet_claims
      WHERE wallet = ${wallet} AND status <> 'failed'`;
    const last = row?.last == null ? null : Number(row.last);
    if (last === null) return null;
    const next = last + deps.cooldownSecs;
    return next > now() ? next : null;
  }

  async function confirm(wire: ReturnType<typeof getBase64EncodedWireTransaction>, sig: string) {
    const deadline = Date.now() + (deps.confirmTimeoutMs ?? 45_000);
    let sentAt = 0;
    while (Date.now() < deadline) {
      if (Date.now() - sentAt > 4_000) {
        sentAt = Date.now();
        await rpc
          .sendTransaction(wire, { encoding: "base64", skipPreflight: true, maxRetries: 0n })
          .send()
          .catch((e: unknown) => log(`faucet: send retry: ${(e as Error).message}`));
      }
      await sleep(500);
      const s = (
        await rpc
          .getSignatureStatuses([sig as never])
          .send()
          .catch(() => null)
      )?.value[0];
      if (s?.err) return false;
      if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized"))
        return true;
    }
    return false;
  }

  async function mint(wallet: Address, ip: string): Promise<FaucetResponse> {
    const c = await clusterInfo();
    if (!c.devnet)
      throw new FaucetError(503, "not_devnet", "The faucet only runs on Solana devnet.");
    const wait = await nextClaimAt(wallet);
    if (wait !== null)
      throw new FaucetError(429, "cooldown", "This wallet already claimed. Come back later.", wait);
    const [ipRow] = await game`
      SELECT count(*)::int AS n FROM faucet_claims
      WHERE ip = ${ip} AND status <> 'failed' AND created_at > ${now() - 86_400}`;
    if (Number(ipRow?.n ?? 0) >= deps.ipMaxPerDay)
      throw new FaucetError(429, "ip_limit", "Too many claims from this network today.");
    const { value: lamports } = await rpc
      .getBalance(deps.faucet.address, { commitment: "confirmed" })
      .send();
    if (lamports < c.ataRent + FEE_MARGIN)
      throw new FaucetError(
        503,
        "faucet_low_sol",
        `The tUSDC faucet is out of devnet SOL. The team has been told; for SOL use ${SOL_FAUCET}.`,
      );
    const [ata] = await findAssociatedTokenPda({
      owner: wallet,
      mint: c.mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    });
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const ixs = [
      await getCreateAssociatedTokenIdempotentInstructionAsync({
        payer: deps.faucet,
        owner: wallet,
        mint: c.mint,
      }),
      getMintToInstruction({
        mint: c.mint,
        token: ata,
        mintAuthority: deps.faucet,
        amount: deps.amount,
      }),
    ];
    const tx = await signTransactionMessageWithSigners(
      pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayerSigner(deps.faucet, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
        (m) => appendTransactionMessageInstructions(ixs, m),
      ),
    );
    const wire = getBase64EncodedWireTransaction(tx);
    const signature = getSignatureFromTransaction(tx);
    const sim = await rpc
      .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed" })
      .send();
    if (sim.value.err) {
      log(`faucet: simulation failed: ${JSON.stringify(sim.value.err)}`);
      throw new FaucetError(502, "send_failed", "The faucet could not mint right now.");
    }
    const at = now();
    await game`
      INSERT INTO faucet_claims (wallet, ip, amount, signature, status, created_at)
      VALUES (${wallet}, ${ip}, ${deps.amount.toString()}, ${signature}, 'pending', ${at})`;
    const ok = await confirm(wire, signature);
    await game`
      UPDATE faucet_claims SET status = ${ok ? "confirmed" : "failed"}
      WHERE signature = ${signature}`;
    if (!ok) throw new FaucetError(502, "send_failed", "The faucet could not mint right now.");
    return { signature, amount: deps.amount.toString(), nextClaimAt: at + deps.cooldownSecs };
  }

  return {
    claim(wallet: Address, ip: string): Promise<FaucetResponse> {
      const running = inflight.get(wallet);
      if (running) return running;
      const p = mint(wallet, ip).finally(() => inflight.delete(wallet));
      inflight.set(wallet, p);
      return p;
    },
    async status(wallet: Address): Promise<FaucetStatusResponse> {
      return { nextClaimAt: await nextClaimAt(wallet) };
    },
  };
}

export type Faucet = ReturnType<typeof createFaucet>;

const body = z.object({ wallet: z.string().max(64) });

export function clientIp(c: Context): string {
  const hops = (c.req.header("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return hops[hops.length - 1] ?? env?.incoming?.socket?.remoteAddress ?? "unknown";
}

export function faucetApi(faucet: Faucet) {
  const app = new Hono();
  const fail = (c: Context, e: unknown) => {
    if (e instanceof FaucetError)
      return c.json(
        {
          error: { code: e.code, message: e.message },
          ...(e.nextClaimAt ? { nextClaimAt: e.nextClaimAt } : {}),
        },
        e.status,
      );
    console.error(`faucet: ${(e as Error).message}`);
    return c.json(
      { error: { code: "internal", message: "Something went wrong. Please try again." } },
      500,
    );
  };
  const badWallet = (c: Context) =>
    c.json({ error: { code: "bad_wallet", message: "Send a Solana wallet address." } }, 400);

  app.post("/v1/faucet", async (c) => {
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success || !isAddress(parsed.data.wallet)) return badWallet(c);
    try {
      return c.json(await faucet.claim(parsed.data.wallet, clientIp(c)));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.get("/v1/faucet/status", async (c) => {
    const wallet = c.req.query("wallet") ?? "";
    if (!isAddress(wallet)) return badWallet(c);
    try {
      return c.json(await faucet.status(wallet));
    } catch (e) {
      return fail(c, e);
    }
  });
  return app;
}
