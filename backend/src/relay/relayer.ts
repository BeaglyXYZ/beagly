import {
  BEAGLY_PROGRAM_ADDRESS,
  DealStatus,
  fetchConfig,
  fetchMaybePlayerAccount,
  fetchMaybeQuickDeal,
  findCardSetPda,
  findConfigPda,
  findPlayerAccountPda,
  findQuickDealPda,
  getQuickDrawInstruction,
  getQuickSettleInstructionAsync,
  type QuickDeal,
} from "@beagly/client";
import type { RelayDealResponse, RelayInfo, RelayPredictResponse } from "@beagly/shared";
import type {
  Address,
  Instruction,
  KeyPairSigner,
  Rpc,
  Signature,
  SolanaRpcApi,
} from "@solana/kit";
import type { Sql } from "../data/db.ts";
import { createDepositRelay, DEFAULT_DEPOSIT_LIMITS, type DepositLimits } from "./deposit.ts";
import { createLimiter } from "./limiter.ts";
import {
  account,
  expectedCloseDeal,
  expectedQuickPredict,
  expectedRequestDeal,
  isCloseDeal,
  isPredict,
  isRequestDeal,
  matchInstructions,
} from "./quick.ts";
import { createSender } from "./send.ts";
import { createSessionRelay, DEFAULT_SESSION_LIMITS, type SessionLimits } from "./session.ts";
import { decodeRelayTx, RelayError } from "./validate.ts";
import { createWithdrawRelay, DEFAULT_WITHDRAW_LIMITS, type WithdrawLimits } from "./withdraw.ts";

export interface RelayLimitsConfig extends DepositLimits, SessionLimits, WithdrawLimits {
  perMinute: number;
  perIpPerMinute: number;
  maxOpenDeals: number;
  maxSkippedPerHour: number;
  minRelayerLamports: bigint;
  maxPriorityLamports: bigint;
  /** Sponsored deposits, sessions and withdrawals (wallet-signed): Solflare raises the priority fee before signing. */
  depositMaxPriorityLamports: bigint;
  maxComputeUnits: number;
  confirmTimeoutMs: number;
}

export const DEFAULT_RELAY_LIMITS: RelayLimitsConfig = {
  ...DEFAULT_DEPOSIT_LIMITS,
  ...DEFAULT_SESSION_LIMITS,
  ...DEFAULT_WITHDRAW_LIMITS,
  perMinute: 30,
  perIpPerMinute: 120,
  maxOpenDeals: 2,
  maxSkippedPerHour: 10,
  minRelayerLamports: 50_000_000n,
  maxPriorityLamports: 10_000n,
  depositMaxPriorityLamports: 200_000n,
  maxComputeUnits: 400_000,
  confirmTimeoutMs: 45_000,
};

export interface RelayerDeps {
  rpc: Rpc<SolanaRpcApi>;
  relayer: KeyPairSigner;
  dataset: Sql;
  game: Sql;
  limits?: Partial<RelayLimitsConfig>;
  now?: () => number;
  log?: (line: string) => void;
  waitForSlot?: (slot: bigint) => Promise<void>;
}

interface Leaf {
  outcome: number;
  metaHash: Uint8Array;
  salt: Uint8Array;
  proof: Uint8Array[];
}

export interface Settled {
  settleSignature: Signature;
  leafIndex: number;
  correct: boolean;
  credited: bigint;
}

const withSide = (d: QuickDeal, i: number, side: number) => {
  const sides = new Uint8Array(d.sides);
  sides[i] = side;
  return sides;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Slots a seed stays in SlotHashes (`SLOT_HASHES_WINDOW` in the program, state/quick.rs). */
const SLOT_HASHES_WINDOW = 512n;
const unhex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));

export function createRelayer(deps: RelayerDeps) {
  const limits = { ...DEFAULT_RELAY_LIMITS, ...deps.limits };
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const log = deps.log ?? ((l: string) => console.log(l));
  const { rpc } = deps;
  const relayer = deps.relayer.address;
  const programId = BEAGLY_PROGRAM_ADDRESS;
  const limiter = createLimiter({ max: limits.perMinute, windowMs: 60_000 });
  const ipLimiter = createLimiter({ max: limits.perIpPerMinute, windowMs: 60_000 });
  const tooMany = () =>
    new RelayError(429, "rate_limited", "Too many requests. Slow down a little.");
  const locks = createLimiter({ max: 1, windowMs: 1 });
  const { sendOwn, cosign, retry } = createSender({
    rpc,
    payer: deps.relayer,
    confirmTimeoutMs: limits.confirmTimeoutMs,
    busyGiveUpMs: 8_000,
    minLamports: limits.minRelayerLamports,
    log: (l) => log(`relay ${l}`),
  });

  let configCache: Promise<{ houseToken: Address; mint: Address; poolToken: Address }> | null =
    null;
  const config = () => {
    configCache ??= (async () => {
      const [addr] = await findConfigPda();
      const c = (await fetchConfig(rpc, addr, { commitment: "confirmed" })).data;
      return { houseToken: c.houseToken, mint: c.mint, poolToken: c.poolToken };
    })().catch((e) => {
      configCache = null;
      throw e;
    });
    return configCache;
  };

  let setsCache: { at: number; v: Promise<Map<Address, number>> } | null = null;
  const quickSets = () => {
    if (!setsCache || Date.now() - setsCache.at > 60_000) {
      const v = (async () => {
        const rows = await deps.dataset`
          SELECT set_id FROM card_sets WHERE kind = 'quick' AND published_tx IS NOT NULL`;
        const m = new Map<Address, number>();
        for (const r of rows) {
          const id = Number(r.set_id);
          const [a] = await findCardSetPda(id);
          m.set(a, id);
        }
        return m;
      })();
      setsCache = { at: Date.now(), v };
      v.catch(() => {
        setsCache = null;
      });
    }
    return setsCache.v;
  };

  async function readLeaf(setId: number, leafIndex: number): Promise<Leaf> {
    const [r] = await deps.dataset`
      SELECT outcome, meta_hash, salt, proof FROM card_set_leaves
      WHERE set_id = ${setId} AND leaf_index = ${leafIndex}`;
    if (!r) throw new RelayError(503, "no_proof", "This card cannot be settled right now.");
    return {
      outcome: Number(r.outcome),
      metaHash: unhex(r.meta_hash),
      salt: unhex(r.salt),
      proof: (r.proof as string[]).map(unhex),
    };
  }

  async function player(playerAccount: Address, signer: Address) {
    const p = await fetchMaybePlayerAccount(rpc, playerAccount, { commitment: "confirmed" });
    if (!p.exists || p.programAddress !== programId)
      throw new RelayError(403, "not_your_account", "No player account at this address.");
    const [pda] = await findPlayerAccountPda({ owner: p.data.owner });
    if (pda !== playerAccount || (signer !== p.data.owner && signer !== p.data.sessionKey))
      throw new RelayError(403, "not_your_account", "This key cannot play for this account.");
    return p.data;
  }

  async function quickDeal(addr: Address): Promise<QuickDeal | null> {
    const d = await fetchMaybeQuickDeal(rpc, addr, { commitment: "confirmed" });
    return d.exists && d.programAddress === programId ? d.data : null;
  }

  async function waitForSlot(seed: bigint) {
    if (deps.waitForSlot) return deps.waitForSlot(seed);
    const deadline = Date.now() + limits.confirmTimeoutMs;
    while (Date.now() < deadline) {
      if ((await rpc.getSlot({ commitment: "confirmed" }).send()) > seed) return;
      await sleep(300);
    }
    throw new RelayError(502, "send_failed", "The draw slot did not arrive in time.");
  }

  async function recordDeal(
    owner: Address,
    playerAccount: Address,
    deal: Address,
    setId: number,
    d: QuickDeal,
    tx: { request?: string; draw?: string },
  ) {
    await deps.game.begin(async (sql) => {
      await sql`
        INSERT INTO players (wallet, player_account) VALUES (${owner}, ${playerAccount})
        ON CONFLICT (wallet) DO UPDATE SET last_seen_at = now()`;
      await sql`
        INSERT INTO deals (deal_address, wallet, set_id, seq, stake, cards, expires_at, request_tx, draw_tx)
        VALUES (${deal}, ${owner}, ${setId}, ${d.seq.toString()}, ${d.stake.toString()},
          ${d.status === DealStatus.Dealt ? [...d.cards].slice(0, d.count) : []},
          ${Number(d.expiresAt)}, ${tx.request ?? null}, ${tx.draw ?? null})
        ON CONFLICT (deal_address) DO UPDATE SET
          cards = excluded.cards,
          request_tx = coalesce(deals.request_tx, excluded.request_tx),
          draw_tx = coalesce(deals.draw_tx, excluded.draw_tx)`;
    });
  }

  async function unplayed(owner: Address, playerAccount: Address, seq: bigint, count: number) {
    if (seq > 0n) {
      const [last] = await findQuickDealPda(playerAccount, seq - 1n);
      const onchain = await quickDeal(last);
      const [row] = await deps.game`
        SELECT d.expires_at, EXISTS (SELECT 1 FROM predictions p WHERE p.deal_address = d.deal_address) AS played
        FROM deals d WHERE d.deal_address = ${last}`;
      const played = onchain ? onchain.predictedMask !== 0 : Boolean(row?.played);
      const expiresAt = onchain ? Number(onchain.expiresAt) : Number(row?.expires_at ?? 0);
      if ((onchain || row) && !played && now() < expiresAt)
        throw new RelayError(
          409,
          "last_deal_unplayed",
          "Predict at least one card of your last deal before asking for a new one.",
        );
    }
    const [skipped] = await deps.game`
      SELECT coalesce(sum(cardinality(d.cards) - (
        SELECT count(*) FROM predictions p WHERE p.deal_address = d.deal_address)), 0)::int AS n
      FROM deals d WHERE d.wallet = ${owner} AND d.created_at > now() - interval '1 hour'`;
    if (Number(skipped?.n ?? 0) + count > limits.maxSkippedPerHour)
      throw new RelayError(
        429,
        "too_many_skips",
        "Too many cards skipped in the last hour. Predict the cards you get first.",
      );
  }

  async function deal(wire: string, ip: string): Promise<RelayDealResponse> {
    if (!ipLimiter.take(ip)) throw tooMany();
    const decoded = await decodeRelayTx(wire, relayer, { programId, ...limits });
    const ixs = decoded.instructions;
    const request = ixs[ixs.length - 1];
    const close = ixs.length === 2 ? ixs[0] : undefined;
    if (
      !request ||
      ixs.length > 2 ||
      !isRequestDeal(request) ||
      (close !== undefined && !isCloseDeal(close))
    )
      throw new RelayError(403, "unexpected_instruction", "Send quick_request_deal only.");
    const signer = account(request, 0);
    const playerAccount = account(request, 3);
    const cardSet = account(request, 4);
    const dealAddr = account(request, 5);
    const count = request.data?.[8] ?? 0;
    if (!signer || !playerAccount || !cardSet || !dealAddr)
      throw new RelayError(403, "unexpected_instruction", "Accounts are missing.");
    const setId = (await quickSets()).get(cardSet);
    if (setId === undefined)
      throw new RelayError(403, "not_quick_set", "This card set is not a published Quick set.");
    const p = await player(playerAccount, signer);
    if (!limiter.take(playerAccount)) throw tooMany();
    const [nextDeal] = await findQuickDealPda(playerAccount, p.dealSeq);
    const expected: Instruction[] = [];
    if (close) {
      const closing = account(close, 2);
      if (!closing) throw new RelayError(403, "unexpected_instruction", "Accounts are missing.");
      expected.push(expectedCloseDeal({ signer, relayer, playerAccount, quickDeal: closing }));
    }
    expected.push(
      await expectedRequestDeal({
        signer,
        relayer,
        playerAccount,
        cardSet,
        quickDeal: nextDeal,
        count,
      }),
    );
    if (!matchInstructions(ixs, expected, relayer, decoded.signers))
      throw new RelayError(
        403,
        "unexpected_instruction",
        "This transaction is not a deal request.",
      );
    const lockKey = `deal:${playerAccount}`;
    const unfinished = await undrawnLastDeal(playerAccount, p.dealSeq);
    if (unfinished) {
      // The last request landed but was never drawn (e.g. a 429 cut the earlier call short):
      // finish that deal instead of sending this one, so no orphan deal holds an open slot.
      if (!locks.lock(lockKey))
        throw new RelayError(409, "in_flight", "A deal request is already on its way.");
      try {
        const [row] = await deps.game`
          SELECT request_tx FROM deals WHERE deal_address = ${unfinished.address}`;
        await recordDeal(
          p.owner,
          playerAccount,
          unfinished.address,
          unfinished.setId,
          unfinished.data,
          {},
        );
        return await finishDeal(p.owner, playerAccount, unfinished, row?.request_tx ?? "");
      } finally {
        locks.unlock(lockKey);
      }
    }
    if (p.openDeals - (close ? 1 : 0) >= limits.maxOpenDeals)
      throw new RelayError(429, "too_many_deals", "Finish or close your open deals first.");
    await unplayed(p.owner, playerAccount, p.dealSeq, count);
    if (!locks.lock(lockKey))
      throw new RelayError(409, "in_flight", "A deal request is already on its way.");
    try {
      const signature = await cosign(decoded.transaction, "quick_request_deal");
      try {
        const requested = await quickDeal(nextDeal);
        if (!requested) throw new Error("the requested deal is not readable yet");
        await recordDeal(p.owner, playerAccount, nextDeal, setId, requested, {
          request: signature,
        });
        return await finishDeal(
          p.owner,
          playerAccount,
          { address: nextDeal, setId, data: requested },
          signature,
        );
      } catch (e) {
        // The request landed: answering "try again" would make the client send a new request
        // and orphan this deal. Name it; the next deal request finishes it (undrawnLastDeal).
        log(`relay deal ${nextDeal} landed but was not drawn: ${(e as Error).message}`);
        throw new RelayError(
          502,
          "deal_not_drawn",
          `Your deal request landed (${nextDeal}) but its cards were not drawn yet. Send a deal request again to finish it.`,
          "landed",
          { deal: nextDeal, signature },
        );
      }
    } finally {
      locks.unlock(lockKey);
    }
  }

  /** The player's last deal if it is ours, not drawn yet and still drawable (seed in SlotHashes). */
  async function undrawnLastDeal(playerAccount: Address, seq: bigint) {
    if (seq === 0n) return null;
    const [address] = await findQuickDealPda(playerAccount, seq - 1n);
    const data = await quickDeal(address);
    if (!data || data.status !== DealStatus.AwaitingDraw) return null;
    const setId = (await quickSets()).get(data.cardSet);
    if (setId === undefined) return null;
    const slot = await rpc.getSlot({ commitment: "confirmed" }).send();
    if (slot > data.seedSlot + SLOT_HASHES_WINDOW) return null;
    return { address, setId, data };
  }

  /** Waits for the seed slot, sends `quick_draw` unless already drawn, records the cards. */
  async function finishDeal(
    owner: Address,
    playerAccount: Address,
    d: { address: Address; setId: number; data: QuickDeal },
    signature: string,
  ): Promise<RelayDealResponse> {
    await waitForSlot(d.data.seedSlot);
    const drawSignature = await retry("quick_draw", async () => {
      const cur = await quickDeal(d.address);
      if (cur?.status === DealStatus.Dealt) return "" as Signature;
      return sendOwn(
        [getQuickDrawInstruction({ quickDeal: d.address, cardSet: d.data.cardSet })],
        "quick_draw",
      );
    });
    const dealt = await quickDeal(d.address);
    if (!dealt || dealt.status !== DealStatus.Dealt)
      throw new RelayError(502, "send_failed", "The cards were not drawn.");
    await recordDeal(owner, playerAccount, d.address, d.setId, dealt, {
      draw: drawSignature || undefined,
    });
    return { signature, drawSignature, deal: d.address, expiresAt: Number(dealt.expiresAt) };
  }

  async function predict(wire: string, ip: string): Promise<RelayPredictResponse> {
    if (!ipLimiter.take(ip)) throw tooMany();
    const decoded = await decodeRelayTx(wire, relayer, { programId, ...limits });
    const ix = decoded.instructions[0];
    if (decoded.instructions.length !== 1 || !ix || !isPredict(ix))
      throw new RelayError(403, "unexpected_instruction", "Send quick_predict only.");
    const signer = account(ix, 0);
    const playerAccount = account(ix, 4);
    const dealAddr = account(ix, 5);
    const cardSet = account(ix, 6);
    const cardIndex = ix.data?.[8] ?? 255;
    const side = ix.data?.[9] ?? 255;
    if (!signer || !playerAccount || !dealAddr || !cardSet)
      throw new RelayError(403, "unexpected_instruction", "Accounts are missing.");
    const setId = (await quickSets()).get(cardSet);
    if (setId === undefined)
      throw new RelayError(403, "not_quick_set", "This card set is not a published Quick set.");
    const p = await player(playerAccount, signer);
    if (!limiter.take(playerAccount)) throw tooMany();
    const c = await config();
    const expected = await expectedQuickPredict({
      signer,
      playerAccount,
      quickDeal: dealAddr,
      cardSet,
      houseToken: c.houseToken,
      cardIndex,
      side,
    });
    if (!matchInstructions(decoded.instructions, [expected], relayer, decoded.signers))
      throw new RelayError(403, "unexpected_instruction", "This transaction is not a prediction.");
    const d = await quickDeal(dealAddr);
    if (
      !d ||
      d.playerAccount !== playerAccount ||
      d.cardSet !== cardSet ||
      d.status !== DealStatus.Dealt ||
      cardIndex >= d.count ||
      now() >= Number(d.expiresAt)
    )
      throw new RelayError(409, "deal_not_open", "This deal is not open for predictions.");
    if ((d.predictedMask >> cardIndex) & 1)
      throw new RelayError(409, "already_predicted", "This card is already predicted.");
    const leafIndex = d.cards[cardIndex] as number;
    const leaf = await readLeaf(setId, leafIndex);
    const lockKey = `predict:${dealAddr}:${cardIndex}`;
    if (!locks.lock(lockKey))
      throw new RelayError(409, "in_flight", "This prediction is already on its way.");
    try {
      const signature = await cosign(decoded.transaction, "quick_predict");
      let settled: Settled | null;
      try {
        settled = await settleLocked(
          dealAddr,
          cardIndex,
          { ...d, sides: withSide(d, cardIndex, side) },
          setId,
          p.owner,
          leaf,
        );
      } catch (e) {
        log(`relay quick_settle failed for ${dealAddr}#${cardIndex}: ${(e as Error).message}`);
        settled = null;
      }
      if (!settled)
        throw new RelayError(
          502,
          "settle_failed",
          `Your prediction landed (${signature}) but its reveal did not. It pays out by timeout if the reveal never comes.`,
        );
      return {
        signature,
        settleSignature: settled.settleSignature,
        setId,
        leafIndex,
        correct: settled.correct,
        credited: settled.credited.toString(),
      };
    } finally {
      locks.unlock(lockKey);
    }
  }

  /**
   * Sends `quick_settle` for one predicted card with the proof from `card_set_leaves`, then writes
   * `deals`, `predictions` and `revealed_leaves`. The caller holds the card's lock. Returns null
   * when the card was settled by someone else first (no fee spent after that is seen).
   */
  async function settleLocked(
    dealAddr: Address,
    cardIndex: number,
    d: QuickDeal,
    setId: number,
    owner: Address,
    known?: Leaf,
  ): Promise<Settled | null> {
    const leafIndex = d.cards[cardIndex] as number;
    const leaf = known ?? (await readLeaf(setId, leafIndex));
    const c = await config();
    const settleIx = await getQuickSettleInstructionAsync({
      playerAccount: d.playerAccount,
      quickDeal: dealAddr,
      cardSet: d.cardSet,
      mint: c.mint,
      poolToken: c.poolToken,
      houseToken: c.houseToken,
      cardIndex,
      outcome: leaf.outcome,
      metaHash: leaf.metaHash,
      salt: leaf.salt,
      proof: leaf.proof,
    });
    const settleSignature = await retry("quick_settle", async () => {
      const cur = await quickDeal(dealAddr);
      if (!cur || (cur.settledMask >> cardIndex) & 1) return null;
      return sendOwn([settleIx], "quick_settle");
    });
    if (!settleSignature) return null;
    const after = await quickDeal(dealAddr);
    const side = d.sides[cardIndex] as number;
    const correct = side === leaf.outcome;
    const credited = correct
      ? (after?.payouts[cardIndex] ?? (d.payouts[cardIndex] || d.stake))
      : 0n;
    const ts = now();
    await recordDeal(owner, d.playerAccount, dealAddr, setId, after ?? d, {});
    await deps.game.begin(async (sql) => {
      await sql`
        INSERT INTO predictions (mode, wallet, set_id, leaf_index, side, outcome, stake, payout,
          deal_address, tx, settled_at)
        VALUES ('quick', ${owner}, ${setId}, ${leafIndex}, ${side}, ${leaf.outcome},
          ${d.stake.toString()}, ${credited.toString()}, ${dealAddr}, ${settleSignature}, ${ts})
        ON CONFLICT (wallet, set_id, leaf_index) DO NOTHING`;
      await sql`
        INSERT INTO revealed_leaves (set_id, leaf_index, revealed_at, tx)
        VALUES (${setId}, ${leafIndex}, ${ts}, ${settleSignature})
        ON CONFLICT (set_id, leaf_index) DO NOTHING`;
    });
    return { settleSignature, leafIndex, correct, credited };
  }

  /**
   * Settles a card predicted by anyone (relayed or sent straight to the program). Skips quietly
   * (null) when the relayer is already settling it, it is settled, or it is not on our Quick set.
   */
  async function settle(dealAddr: Address, cardIndex: number): Promise<Settled | null> {
    const lockKey = `predict:${dealAddr}:${cardIndex}`;
    if (!locks.lock(lockKey)) return null;
    try {
      const d = await quickDeal(dealAddr);
      if (
        !d ||
        d.status !== DealStatus.Dealt ||
        cardIndex >= d.count ||
        !((d.predictedMask >> cardIndex) & 1) ||
        (d.settledMask >> cardIndex) & 1
      )
        return null;
      const setId = (await quickSets()).get(d.cardSet);
      if (setId === undefined)
        throw new RelayError(403, "not_quick_set", `${d.cardSet} is not a published Quick set.`);
      const p = await fetchMaybePlayerAccount(rpc, d.playerAccount, { commitment: "confirmed" });
      if (!p.exists) throw new RelayError(403, "not_your_account", "No player account.");
      return await settleLocked(dealAddr, cardIndex, d, setId, p.data.owner);
    } finally {
      locks.unlock(lockKey);
    }
  }

  const sponsoredDeposit = createDepositRelay({
    rpc,
    relayer: deps.relayer,
    game: deps.game,
    limits,
    now,
    log,
    decode: (wire) =>
      decodeRelayTx(wire, relayer, {
        programId,
        ...limits,
        maxPriorityLamports: limits.depositMaxPriorityLamports,
      }),
    config,
    cosign,
  });
  async function deposit(wire: string, ip: string) {
    if (!ipLimiter.take(ip)) throw tooMany();
    return sponsoredDeposit.deposit(wire, ip);
  }

  const sponsoredSession = createSessionRelay({
    rpc,
    relayer: deps.relayer,
    game: deps.game,
    limits,
    now,
    log,
    // Signed by the owner's wallet, so Solflare raises the priority fee as on deposits.
    decode: (wire) =>
      decodeRelayTx(wire, relayer, {
        programId,
        ...limits,
        maxPriorityLamports: limits.depositMaxPriorityLamports,
      }),
    cosign,
  });
  async function session(wire: string, ip: string) {
    if (!ipLimiter.take(ip)) throw tooMany();
    return sponsoredSession.session(wire, ip);
  }

  const sponsoredWithdraw = createWithdrawRelay({
    rpc,
    relayer: deps.relayer,
    game: deps.game,
    limits,
    now,
    log,
    config,
    // Signed by the owner's wallet, so Solflare raises the priority fee as on deposits.
    decode: (wire) =>
      decodeRelayTx(wire, relayer, {
        programId,
        ...limits,
        maxPriorityLamports: limits.depositMaxPriorityLamports,
      }),
    cosign,
  });
  async function withdraw(wire: string, ip: string) {
    if (!ipLimiter.take(ip)) throw tooMany();
    return sponsoredWithdraw.withdraw(wire, ip);
  }

  const info = (): RelayInfo => ({ relayer });

  return {
    info,
    deal,
    predict,
    settle,
    deposit,
    session,
    withdraw,
    reconcileDeposits: sponsoredDeposit.reconcile,
  };
}

export type Relayer = ReturnType<typeof createRelayer>;
