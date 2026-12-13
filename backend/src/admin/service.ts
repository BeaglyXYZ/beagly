import { createHash } from "node:crypto";
import {
  BEAGLY_PROGRAM_ADDRESS,
  fetchAllMaybeCardSet,
  fetchConfig,
  fetchHouseVault,
  fetchMaybeRoyaleSettings,
  findCardSetPda,
  findConfigPda,
  findHousePda,
  findRoomPda,
  findRoyaleSettingsPda,
  getFundHouseInstructionAsync,
  getScheduleRoomInstructionAsync,
  getSetCardSetStakeInstructionAsync,
  getSetPauseInstructionAsync,
  getSetRoyaleSettingsInstructionAsync,
  getUpdateConfigInstructionAsync,
} from "@beagly/client";
import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  decompileTransactionMessage,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Instruction,
  pipe,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { z } from "zod";
import type { Sql } from "../data/db.ts";
import { randomPublicRoomId } from "../rooms/schedule.ts";

export class AdminError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 422;
  readonly code: string;
  constructor(status: 400 | 403 | 404 | 409 | 422, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface AdminDeps {
  rpc: Rpc<SolanaRpcApi>;
  dataset: Sql;
  game: Sql;
  keys: { relayer?: Address; faucet?: Address; scheduler?: Address };
  now?: () => number;
}

const u64 = z
  .string()
  .regex(/^\d{1,20}$/)
  .transform(BigInt);
const i64 = z
  .number()
  .int()
  .min(0)
  .max(2 ** 53 - 1);

export const ACTIONS = {
  schedule_room: z.object({
    setId: z.number().int().min(0).optional(),
    entry: u64,
    startTs: i64,
  }),
  set_royale_settings: z.object({
    pickTimeSecs: i64,
    revealTimeSecs: i64,
    roundsMax: z.number().int().min(1).max(32),
    allowedEntries: z.array(u64).length(4),
    maxPlayers: z.number().int().min(2).max(16),
    feeBps: z.number().int().min(0).max(10_000),
    minLeadSecs: i64,
    maxLeadSecs: i64,
    stuckTimeoutSecs: i64,
  }),
  set_pause: z.object({ paused: z.number().int().min(0).max(7) }),
  update_config: z.object({
    houseEdgeBps: z.number().int().min(0).max(10_000),
    maxLiabilityBps: z.number().int().min(0).max(10_000),
    quickDailyLimit: u64,
    quickRevealTimeoutSecs: u64,
    quickDealTtlSecs: u64,
  }),
  set_card_set_stake: z.object({ setId: z.number().int().min(0), stake: u64 }),
  fund_house: z.object({ amount: u64 }),
} as const;

export type AdminAction = keyof typeof ACTIONS;

const AUTHORITY_ONLY = new Set<string>(["update_config", "set_card_set_stake"]);

const json = (v: unknown) =>
  JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

const sameIx = (a: Instruction, b: Instruction) =>
  a.programAddress === b.programAddress &&
  Buffer.compare(Buffer.from(a.data ?? []), Buffer.from(b.data ?? [])) === 0 &&
  (a.accounts ?? []).length === (b.accounts ?? []).length &&
  (a.accounts ?? []).every((x, i) => x.address === b.accounts?.[i]?.address);

export function createAdmin(deps: AdminDeps) {
  const { rpc, game } = deps;
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));

  const config = async () =>
    (await fetchConfig(rpc, (await findConfigPda())[0], { commitment: "confirmed" })).data;

  let admins: { at: number; v: Promise<Address[]> } | null = null;
  async function isAdmin(wallet: Address) {
    if (!admins || Date.now() - admins.at > 30_000) {
      const v = config().then((c) => [c.authority, ...c.admins.slice(0, c.adminCount)]);
      admins = { at: Date.now(), v };
      v.catch(() => {
        admins = null;
      });
    }
    return (await admins.v).includes(wallet);
  }

  async function sol(a?: Address) {
    if (!a) return null;
    const { value } = await rpc.getBalance(a, { commitment: "confirmed" }).send();
    return { address: a, lamports: value.toString(), sol: Number(value) / 1e9 };
  }

  let cached: { at: number; v: Promise<unknown> } | null = null;
  function overview() {
    if (!cached || Date.now() - cached.at > 5_000) {
      const v = readOverview();
      cached = { at: Date.now(), v };
      v.catch(() => {
        cached = null;
      });
    }
    return cached.v;
  }

  async function readOverview() {
    const c = await config();
    const house = (
      await fetchHouseVault(rpc, (await findHousePda())[0], { commitment: "confirmed" })
    ).data;
    const bal = await rpc.getTokenAccountBalance(c.houseToken, { commitment: "confirmed" }).send();
    const balance = BigInt(bal.value.amount);
    const rs = await fetchMaybeRoyaleSettings(rpc, (await findRoyaleSettingsPda())[0], {
      commitment: "confirmed",
    });
    const royale = rs.exists ? rs.data.params : null;
    return json({
      vault: {
        houseToken: c.houseToken,
        balance,
        reservedLiability: house.reservedLiability,
        totalFunded: house.totalFunded,
        totalWithdrawn: house.totalWithdrawn,
        pnl: balance - house.totalFunded + house.totalWithdrawn,
        quickWon: house.totalWon,
        quickPaid: house.totalPaid,
        royaleFees: house.totalFees,
        predictions: house.predictions,
        playerWins: house.playerWins,
        playerLosses: house.playerLosses,
        timeouts: house.timeouts,
      },
      config: {
        authority: c.authority,
        relayer: c.relayer,
        admins: c.admins.slice(0, c.adminCount),
        paused: c.paused,
        params: c.params,
      },
      royaleSettings: royale,
      keys: {
        relayer: await sol(deps.keys.relayer),
        faucet: await sol(deps.keys.faucet),
        scheduler: await sol(deps.keys.scheduler),
      },
    });
  }

  async function rooms() {
    const rows = await game`
      SELECT r.room_address, r.room_id::text, r.set_id, r.private, r.creator, r.entry::text,
        r.max_players, r.starts_at, r.status, r.started_at, r.finished_at, r.closed_at, r.create_tx,
        (SELECT count(*) FROM room_players p WHERE p.room_address = r.room_address)::int AS players,
        (SELECT count(*) FROM room_rounds x WHERE x.room_address = r.room_address AND x.status = 'confirmed')::int AS rounds
      FROM rooms r
      WHERE r.closed_at IS NULL OR r.closed_at > ${now() - 86_400}
      ORDER BY (r.closed_at IS NULL) DESC, r.starts_at DESC
      LIMIT 200`;
    return rows.map((r) => ({
      address: r.room_address,
      roomId: r.room_id,
      setId: Number(r.set_id),
      private: r.private,
      creator: r.creator,
      entry: r.entry,
      players: r.players,
      maxPlayers: Number(r.max_players),
      startsAt: Number(r.starts_at),
      status: r.status,
      rounds: r.rounds,
      startedAt: r.started_at === null ? null : Number(r.started_at),
      finishedAt: r.finished_at === null ? null : Number(r.finished_at),
      closedAt: r.closed_at === null ? null : Number(r.closed_at),
      createTx: r.create_tx,
    }));
  }

  async function sets() {
    const rows = await deps.dataset`
      SELECT set_id, kind, rule_version, leaf_count, n_rug, merkle_root, published_tx
      FROM card_sets WHERE published_tx IS NOT NULL ORDER BY set_id`;
    const addrs = await Promise.all(
      rows.map(async (r) => (await findCardSetPda(Number(r.set_id)))[0]),
    );
    const onchain = addrs.length
      ? await fetchAllMaybeCardSet(rpc, addrs, { commitment: "confirmed" })
      : [];
    const revealed = await game`
      SELECT set_id, count(*)::int AS n FROM revealed_leaves GROUP BY set_id`;
    const rev = new Map(revealed.map((r) => [Number(r.set_id), Number(r.n)]));
    return rows.map((r, i) => {
      const a = onchain[i];
      const used = a?.exists ? a.data.usedCount : null;
      return {
        setId: Number(r.set_id),
        kind: r.kind,
        ruleVersion: r.rule_version,
        address: addrs[i],
        leafCount: Number(r.leaf_count),
        nRug: Number(r.n_rug),
        root: r.merkle_root,
        publishTx: r.published_tx,
        stake: a?.exists ? a.data.stake.toString() : null,
        used,
        left: used === null || r.kind === "practice" ? null : Number(r.leaf_count) - used,
        revealedRecorded: rev.get(Number(r.set_id)) ?? 0,
      };
    });
  }

  async function players(limit: number, offset: number) {
    const rows = await game`
      SELECT p.wallet, p.player_account, p.first_seen_at, p.last_seen_at,
        coalesce(sum(l.predictions), 0)::int AS predictions,
        coalesce(sum(l.correct), 0)::int AS correct,
        coalesce(sum(l.pnl), 0)::text AS pnl,
        (SELECT count(*) FROM room_players rp WHERE rp.wallet = p.wallet)::int AS rooms
      FROM players p LEFT JOIN leaderboard l ON l.wallet = p.wallet
      GROUP BY p.wallet
      ORDER BY p.last_seen_at DESC
      LIMIT ${limit} OFFSET ${offset}`;
    const [{ n } = { n: 0 }] = await game`SELECT count(*)::int AS n FROM players`;
    return {
      total: Number(n),
      players: rows.map((r) => ({
        wallet: r.wallet,
        playerAccount: r.player_account,
        firstSeenAt: Math.floor(new Date(r.first_seen_at).getTime() / 1000),
        lastSeenAt: Math.floor(new Date(r.last_seen_at).getTime() / 1000),
        predictions: r.predictions,
        correct: r.correct,
        pnl: r.pnl,
        rooms: r.rooms,
      })),
    };
  }

  async function log(limit: number) {
    const rows = await game`
      SELECT id::int, admin_wallet, action, params, status, tx, created_at
      FROM admin_log ORDER BY id DESC LIMIT ${limit}`;
    return rows.map((r) => ({
      id: r.id,
      admin: r.admin_wallet,
      action: r.action,
      params: r.params,
      status: r.status,
      tx: r.tx,
      at: Math.floor(new Date(r.created_at).getTime() / 1000),
    }));
  }

  async function build(admin: Address, action: AdminAction, raw: unknown) {
    const parsed = ACTIONS[action].safeParse(raw);
    if (!parsed.success)
      throw new AdminError(
        400,
        "bad_params",
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      );
    const p = parsed.data as Record<string, unknown>;
    const signer = createNoopSigner(admin);
    const [configAddr] = await findConfigPda();
    const extra: Record<string, unknown> = {};
    let ixs: Instruction[];
    switch (action) {
      case "schedule_room": {
        const a = p as z.infer<(typeof ACTIONS)["schedule_room"]>;
        let setId = a.setId;
        if (setId === undefined) {
          const [s] = await deps.dataset`
            SELECT set_id FROM card_sets WHERE kind = 'royale' AND published_tx IS NOT NULL
            ORDER BY set_id DESC LIMIT 1`;
          if (!s) throw new AdminError(409, "no_royale_set", "No published Royale set.");
          setId = Number(s.set_id);
        }
        const roomId = randomPublicRoomId();
        const [room] = await findRoomPda({ roomId });
        extra.setId = setId;
        extra.roomId = roomId.toString();
        extra.room = room;
        ixs = [
          await getScheduleRoomInstructionAsync({
            admin: signer,
            cardSet: (await findCardSetPda(setId))[0],
            roomId,
            entry: a.entry,
            startTs: a.startTs,
            private: false,
          }),
        ];
        break;
      }
      case "set_royale_settings": {
        const a = p as z.infer<(typeof ACTIONS)["set_royale_settings"]>;
        ixs = [
          await getSetRoyaleSettingsInstructionAsync({
            admin: signer,
            params: { ...a, allowedEntries: a.allowedEntries },
          }),
        ];
        break;
      }
      case "set_pause":
        ixs = [
          await getSetPauseInstructionAsync({
            admin: signer,
            config: configAddr,
            paused: (p as { paused: number }).paused,
          }),
        ];
        break;
      case "update_config": {
        const a = p as z.infer<(typeof ACTIONS)["update_config"]>;
        ixs = [
          await getUpdateConfigInstructionAsync({ admin: signer, config: configAddr, params: a }),
        ];
        break;
      }
      case "set_card_set_stake": {
        const a = p as z.infer<(typeof ACTIONS)["set_card_set_stake"]>;
        ixs = [
          await getSetCardSetStakeInstructionAsync({
            admin: signer,
            config: configAddr,
            cardSet: (await findCardSetPda(a.setId))[0],
            stake: a.stake,
          }),
        ];
        break;
      }
      case "fund_house": {
        const c = await config();
        const [adminToken] = await findAssociatedTokenPda({
          owner: admin,
          mint: c.mint,
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
        });
        ixs = [
          await getFundHouseInstructionAsync({
            admin: signer,
            mint: c.mint,
            adminToken,
            houseToken: c.houseToken,
            amount: (p as { amount: bigint }).amount,
          }),
        ];
        break;
      }
    }
    return { ixs, params: json({ ...p, ...extra }) as Record<string, unknown> };
  }

  async function prepare(admin: Address, action: string, raw: unknown) {
    if (!(action in ACTIONS))
      throw new AdminError(404, "unknown_action", `No admin action ${action}.`);
    if (AUTHORITY_ONLY.has(action) && (await config()).authority !== admin)
      throw new AdminError(403, "authority_only", "Only the Config authority can do this.");
    const { ixs, params } = await build(admin, action as AdminAction, raw);
    const {
      context: { slot },
      value: blockhash,
    } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(admin, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
    );
    const compiled = compileTransaction(message);
    const sim = await rpc
      .simulateTransaction(getBase64EncodedWireTransaction(compiled), {
        encoding: "base64",
        commitment: "confirmed",
        sigVerify: false,
        replaceRecentBlockhash: true,
      })
      .send();
    const simError = sim.value.err
      ? ((sim.value.logs ?? []).map((l) => /Error Code: (\w+)/.exec(l)?.[1]).find(Boolean) ??
        JSON.stringify(sim.value.err))
      : null;
    const logged = {
      ...params,
      instructions: ixs.map((ix) => ({
        program: ix.programAddress,
        data: Buffer.from(ix.data ?? []).toString("hex"),
        accounts: (ix.accounts ?? []).map((a) => a.address),
      })),
      messageSha256: sha256(new Uint8Array(compiled.messageBytes)),
      slot: String(slot),
      simulation: simError ?? "ok",
    };
    const [row] = await game`
      INSERT INTO admin_log (admin_wallet, action, params, status)
      VALUES (${admin}, ${action}, ${game.json(logged as never)}, 'prepared') RETURNING id::int`;
    return {
      id: Number(row?.id),
      action,
      params,
      tx: getBase64EncodedWireTransaction(compiled),
      simulation: simError ? { ok: false, error: simError } : { ok: true },
    };
  }

  async function confirm(admin: Address, id: number, signature: string) {
    const [row] = await game`
      SELECT action, params FROM admin_log
      WHERE id = ${id} AND admin_wallet = ${admin} AND status = 'prepared'`;
    if (!row) throw new AdminError(404, "no_prepared", "No prepared action with this id for you.");
    const [done] = await game`
      SELECT status FROM admin_log
      WHERE status <> 'prepared' AND params->>'prepared' = ${String(id)}`;
    if (done)
      throw new AdminError(409, "already_recorded", `This action is already ${done.status}.`);
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature))
      throw new AdminError(400, "bad_signature", "Send the transaction signature.");
    const [used] = await game`SELECT 1 FROM admin_log WHERE tx = ${signature}`;
    if (used)
      throw new AdminError(409, "signature_used", "This transaction already confirmed an action.");
    const tx = await rpc
      .getTransaction(signature as Signature, {
        commitment: "confirmed",
        encoding: "base64",
        maxSupportedTransactionVersion: 0,
      })
      .send();
    if (!tx)
      throw new AdminError(409, "not_found", "The transaction is not confirmed yet. Try again.");
    const decoded = getTransactionDecoder().decode(
      new Uint8Array(Buffer.from(tx.transaction[0], "base64")),
    );
    const message = decompileTransactionMessage(
      getCompiledTransactionMessageDecoder().decode(decoded.messageBytes) as Parameters<
        typeof decompileTransactionMessage
      >[0],
    );
    const params = row.params as {
      instructions: { program: string; data: string; accounts: string[] }[];
      slot?: string;
    } & Record<string, unknown>;
    if (!params.slot || BigInt(tx.slot) <= BigInt(params.slot))
      throw new AdminError(
        422,
        "tx_too_old",
        "This transaction was sent before the action was prepared.",
      );
    const expected: Instruction[] = params.instructions.map((ix) => ({
      programAddress: address(ix.program),
      data: new Uint8Array(Buffer.from(ix.data, "hex")),
      accounts: ix.accounts.map((a) => ({ address: address(a), role: 0 })),
    }));
    const signedBy = Object.keys(decoded.signatures).includes(admin);
    const contains = expected.every((e) =>
      message.instructions.some((r) => sameIx(r as Instruction, e)),
    );
    const foreign = message.instructions.some(
      (r) =>
        r.programAddress === BEAGLY_PROGRAM_ADDRESS &&
        !expected.some((e) => sameIx(r as Instruction, e)),
    );
    if (!signedBy || !contains || foreign)
      throw new AdminError(422, "tx_mismatch", "This transaction is not the prepared action.");
    const status = tx.meta?.err ? "failed" : "confirmed";
    await game
      .begin(async (sql) => {
        await sql`
        INSERT INTO admin_log (admin_wallet, action, params, status, tx)
        VALUES (${admin}, ${row.action}, ${sql.json({ prepared: String(id), ...(tx.meta?.err ? { error: JSON.stringify(json(tx.meta.err)) } : {}) } as never)}, ${status}, ${signature})`;
        if (status === "confirmed" && row.action === "schedule_room") {
          const s = await scheduled(params.room as string);
          if (s)
            await sql`
            INSERT INTO rooms (room_address, room_id, set_id, private, creator, entry, max_players,
              rounds_max, pick_time_secs, starts_at, status, create_tx)
            VALUES (${params.room as string}, ${String(params.roomId)}, ${Number(params.setId)}, false,
              ${admin}, ${s.entry}, ${s.maxPlayers}, ${s.roundsMax}, ${s.pickTimeSecs}, ${s.startTs},
              'open', ${signature})
            ON CONFLICT DO NOTHING`;
        }
      })
      .catch((e: { code?: string }) => {
        if (e.code === "23505")
          throw new AdminError(
            409,
            "already_recorded",
            "This action or transaction is already recorded.",
          );
        throw e;
      });
    return { id, status, signature };
  }

  async function scheduled(room: string) {
    const { fetchMaybeRoom } = await import("@beagly/client");
    const r = await fetchMaybeRoom(rpc, address(room), { commitment: "confirmed" });
    if (!r.exists) return null;
    return {
      entry: r.data.entry.toString(),
      maxPlayers: r.data.maxPlayers,
      roundsMax: r.data.roundsMax,
      pickTimeSecs: Number(r.data.pickTimeSecs),
      startTs: Number(r.data.startTs),
    };
  }

  return { isAdmin, overview, rooms, sets, players, log, prepare, confirm };
}

export type Admin = ReturnType<typeof createAdmin>;
