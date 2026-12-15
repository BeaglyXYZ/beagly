// Devnet reads for the wallet modes: Config, the player's account and balances, Quick deals.
// Read-only: one RPC per call, no wallet needed.

import {
  DealStatus,
  fetchConfig,
  fetchMaybeCardSet,
  fetchMaybePlayerAccount,
  fetchMaybeQuickDeal,
  findCardSetPda,
  findConfigPda,
  findPlayerAccountPda,
  findQuickDealPda,
  type PlayerAccount,
  type QuickDeal,
} from "@beagly/client";
import type { CardSetInfo } from "@beagly/shared";
import {
  type Address,
  address,
  createSolanaRpc,
  getAddressEncoder,
  getProgramDerivedAddress,
  isSolanaError,
  SOLANA_ERROR__JSON_RPC__INVALID_PARAMS,
} from "@solana/kit";
import { api } from "@/lib/api";
import { RPC_URL } from "@/lib/env";

export const rpc = createSolanaRpc(RPC_URL);

export const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
/** Set 3 is the published Quick set on devnet (contract/CLAUDE.md "Devnet state"). */
const QUICK_SET_FALLBACK = Number(process.env.NEXT_PUBLIC_QUICK_SET_ID ?? 3);

export interface GameConfig {
  mint: Address;
  poolToken: Address;
  houseToken: Address;
  relayer: Address;
  houseEdgeBps: number;
  quickDealTtlSecs: number;
}

let configCache: Promise<GameConfig> | null = null;

/** The program's Config account (mint, vault token accounts, Quick params), read once per page. */
export function gameConfig(): Promise<GameConfig> {
  configCache ??= (async () => {
    const [pda] = await findConfigPda();
    const c = (await fetchConfig(rpc, pda, { commitment: "confirmed" })).data;
    return {
      mint: c.mint,
      poolToken: c.poolToken,
      houseToken: c.houseToken,
      relayer: c.relayer,
      houseEdgeBps: c.params.houseEdgeBps,
      quickDealTtlSecs: Number(c.params.quickDealTtlSecs),
    };
  })().catch((e) => {
    configCache = null;
    throw e;
  });
  return configCache;
}

/** The wallet's associated token account for `mint` (classic SPL Token program). */
export async function findAta(owner: Address, mint: Address): Promise<Address> {
  const enc = getAddressEncoder();
  const [ata] = await getProgramDerivedAddress({
    programAddress: ATA_PROGRAM,
    seeds: [enc.encode(owner), enc.encode(TOKEN_PROGRAM), enc.encode(mint)],
  });
  return ata;
}

export interface WalletBalances {
  /** tUSDC in the wallet's token account, base units; 0n when the account does not exist yet. */
  tusdc: bigint;
  /** False until the faucet (or anyone) creates the wallet's tUSDC account. */
  hasTokenAccount: boolean;
  lamports: bigint;
}

export async function walletBalances(owner: Address): Promise<WalletBalances> {
  const { mint } = await gameConfig();
  const ata = await findAta(owner, mint);
  const [token, sol] = await Promise.all([
    rpc
      .getTokenAccountBalance(ata, { commitment: "confirmed" })
      .send()
      .then((r) => ({ amount: BigInt(r.value.amount), exists: true }))
      .catch((e: unknown) => {
        // A missing account comes back as JSON-RPC "invalid params" (-32602, "could not find
        // account"). Matched by code: production builds of Kit drop the message text, so a new
        // wallet would read as an error ("Solana error #-32602"). Anything else is a real failure.
        if (
          isSolanaError(e, SOLANA_ERROR__JSON_RPC__INVALID_PARAMS) ||
          /could not find account|Invalid param/i.test(String((e as Error)?.message))
        )
          return { amount: 0n, exists: false };
        throw e;
      }),
    rpc.getBalance(owner, { commitment: "confirmed" }).send(),
  ]);
  return { tusdc: token.amount, hasTokenAccount: token.exists, lamports: sol.value };
}

export interface Player {
  address: Address;
  data: PlayerAccount;
}

/** The PlayerAccount PDA of a wallet, or null before its first deposit. */
export async function fetchPlayer(owner: Address): Promise<Player | null> {
  const [pda] = await findPlayerAccountPda({ owner });
  const acc = await fetchMaybePlayerAccount(rpc, pda, { commitment: "confirmed" });
  return acc.exists ? { address: pda, data: acc.data } : null;
}

export const playerPda = async (owner: Address) => (await findPlayerAccountPda({ owner }))[0];

export interface QuickSet {
  setId: number;
  address: Address;
  /** Fixed stake per card, base units (from the CardSet account). */
  stake: bigint;
  pRugBps: number;
}

let quickSetCache: Promise<QuickSet> | null = null;

/**
 * The Quick card set to deal from: the newest `kind: "quick"` set from `GET /v1/sets` when the
 * backend serves it, else set 3 (NEXT_PUBLIC_QUICK_SET_ID). Stake and RUG share are read onchain.
 */
export function quickSet(): Promise<QuickSet> {
  quickSetCache ??= (async () => {
    const listed = await api<{ sets: CardSetInfo[] }>("/v1/sets")
      .then((r) => r.sets.filter((s) => s.kind === "quick").at(-1)?.setId)
      .catch(() => undefined);
    const setId = listed ?? QUICK_SET_FALLBACK;
    const [pda] = await findCardSetPda(setId);
    const acc = await fetchMaybeCardSet(rpc, pda, { commitment: "confirmed" });
    if (!acc.exists) throw new Error(`Quick card set ${setId} is not on Solana.`);
    return { setId, address: pda, stake: acc.data.stake, pRugBps: acc.data.pRugBps };
  })().catch((e) => {
    quickSetCache = null;
    throw e;
  });
  return quickSetCache;
}

export interface Deal {
  address: Address;
  data: QuickDeal;
}

export async function fetchDeal(playerAccount: Address, seq: bigint): Promise<Deal | null> {
  const [pda] = await findQuickDealPda(playerAccount, seq);
  return fetchDealAt(pda);
}

export async function fetchDealAt(addr: Address): Promise<Deal | null> {
  const acc = await fetchMaybeQuickDeal(rpc, addr, { commitment: "confirmed" });
  return acc.exists ? { address: addr, data: acc.data } : null;
}

const bit = (mask: number, i: number) => ((mask >> i) & 1) === 1;

/** Card positions of a drawn deal that have no prediction yet. */
export const unpredicted = (d: QuickDeal): number[] =>
  d.status === DealStatus.Dealt
    ? Array.from({ length: d.count }, (_, i) => i).filter((i) => !bit(d.predictedMask, i))
    : [];

/** Mirrors the program's `close_quick_deal` check for a drawn deal: nothing predicted is unsettled. */
export const isClosable = (d: QuickDeal): boolean =>
  d.status === DealStatus.Dealt && (d.predictedMask & ~d.settledMask) === 0;

export const nowSecs = () => Math.floor(Date.now() / 1000);
