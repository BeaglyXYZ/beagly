import { BEAGLY_PROGRAM_ADDRESS, fetchConfig, findConfigPda } from "@beagly/client";
import type { FaucetResponse, FaucetStatusResponse } from "@beagly/shared";
import {
  type Address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  isAddress,
  isOffCurveAddress,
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
import { clientIp } from "../relay/index.ts";
import { isRpcBusy, rpcBusyResponse } from "../relay/rpc.ts";

export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const SOL_FAUCET = "https://faucet.solana.com";
const FEE_MARGIN = 20_000n;
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ASSOCIATED_TOKEN_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
/** A mint every send of which was refused with 429 for this long cannot land: give up as busy. */
const BUSY_GIVE_UP_MS = 8_000;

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
  maxPerDay: number;
  minLamports: bigint;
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

  type Landed = "confirmed" | "failed" | "unknown";

  async function confirm(
    wire: ReturnType<typeof getBase64EncodedWireTransaction>,
    sig: string,
    lastValidBlockHeight: bigint,
  ): Promise<{ landed: Landed; limited?: unknown }> {
    const started = Date.now();
    const deadline = started + (deps.confirmTimeoutMs ?? 180_000);
    let sentAt = 0;
    let accepted = false;
    let limited: unknown = null;
    while (Date.now() < deadline) {
      if (Date.now() - sentAt > 4_000) {
        sentAt = Date.now();
        await rpc
          .sendTransaction(wire, { encoding: "base64", skipPreflight: true, maxRetries: 0n })
          .send()
          .then(() => {
            accepted = true;
          })
          .catch((e: unknown) => {
            if (isRpcBusy(e)) limited = e;
            else accepted = true;
            log(`faucet: send retry: ${(e as Error).message}`);
          });
      }
      if (!accepted && limited && Date.now() - started >= BUSY_GIVE_UP_MS)
        return { landed: "failed", limited };
      await sleep(500);
      const s = (
        await rpc
          .getSignatureStatuses([sig as never])
          .send()
          .catch(() => null)
      )?.value[0];
      if (s?.err) return { landed: "failed" };
      if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized"))
        return { landed: "confirmed" };
      if (!s) {
        const height = await rpc
          .getBlockHeight({ commitment: "confirmed" })
          .send()
          .catch(() => null);
        if (height !== null && height > lastValidBlockHeight) {
          const late = (
            await rpc
              .getSignatureStatuses([sig as never], { searchTransactionHistory: true })
              .send()
              .catch(() => null)
          )?.value[0];
          if (late && !late.err) return { landed: "confirmed" };
          if (!late) return { landed: "failed" };
        }
      }
    }
    return { landed: "unknown" };
  }

  const refused = (c: { mint: Address }) =>
    new Set<string>([
      deps.faucet.address,
      c.mint,
      TOKEN_PROGRAM_ADDRESS,
      TOKEN_2022_PROGRAM,
      ASSOCIATED_TOKEN_PROGRAM,
      SYSTEM_PROGRAM,
      BEAGLY_PROGRAM_ADDRESS,
    ]);

  const lowSol = () =>
    new FaucetError(
      503,
      "faucet_low_sol",
      `The tUSDC faucet is out of devnet SOL. The team has been told; for SOL use ${SOL_FAUCET}.`,
    );

  async function mint(wallet: Address, ip: string): Promise<FaucetResponse> {
    const c = await clusterInfo();
    if (!c.devnet)
      throw new FaucetError(503, "not_devnet", "The faucet only runs on Solana devnet.");
    if (refused(c).has(wallet) || isOffCurveAddress(wallet))
      throw new FaucetError(400, "bad_wallet", "Send the address of a player wallet.");
    const wait = await nextClaimAt(wallet);
    if (wait !== null)
      throw new FaucetError(429, "cooldown", "This wallet already claimed. Come back later.", wait);
    const perClaim = c.ataRent + FEE_MARGIN;
    const { value: lamports } = await rpc
      .getBalance(deps.faucet.address, { commitment: "confirmed" })
      .send();
    if (lamports < perClaim + deps.minLamports) throw lowSol();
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
    await game.begin(async (sql) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('beagly:faucet'))`;
      const [n] = await sql`
        SELECT
          count(*) FILTER (WHERE wallet = ${wallet} AND created_at > ${at - deps.cooldownSecs})::int AS wallet,
          count(*) FILTER (WHERE ip = ${ip} AND created_at > ${at - 86_400})::int AS ip,
          count(*) FILTER (WHERE created_at > ${at - 86_400})::int AS day,
          count(*) FILTER (WHERE status IN ('pending', 'unknown'))::int AS open
        FROM faucet_claims WHERE status <> 'failed'`;
      if (Number(n?.wallet) > 0)
        throw new FaucetError(
          429,
          "cooldown",
          "This wallet already claimed. Come back later.",
          (await nextClaimAt(wallet)) ?? at + deps.cooldownSecs,
        );
      if (Number(n?.ip) >= deps.ipMaxPerDay)
        throw new FaucetError(429, "ip_limit", "Too many claims from this network today.");
      if (Number(n?.day) >= deps.maxPerDay)
        throw new FaucetError(
          429,
          "daily_cap",
          "The faucet has given out today's tUSDC. Try again tomorrow.",
        );
      if (lamports < BigInt(Number(n?.open) + 1) * perClaim + deps.minLamports) throw lowSol();
      await sql`
        INSERT INTO faucet_claims (wallet, ip, amount, signature, status, created_at)
        VALUES (${wallet}, ${ip}, ${deps.amount.toString()}, ${signature}, 'pending', ${at})`;
    });
    const { landed, limited } = await confirm(wire, signature, blockhash.lastValidBlockHeight);
    await game`UPDATE faucet_claims SET status = ${landed} WHERE signature = ${signature}`;
    if (limited) throw limited;
    if (landed !== "confirmed")
      throw new FaucetError(
        502,
        "send_failed",
        landed === "unknown"
          ? "The faucet sent your tUSDC but could not confirm it yet. Check your wallet in a minute."
          : "The faucet could not mint right now.",
      );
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

export function faucetApi(faucet: Faucet, o: { proxyHops?: number } = {}) {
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
    if (isRpcBusy(e)) return rpcBusyResponse(c);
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
      return c.json(await faucet.claim(parsed.data.wallet, clientIp(c, o.proxyHops)));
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
