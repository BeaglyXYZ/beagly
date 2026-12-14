// Battle Royale (#34): room routes of the backend (docs/design/api-contract.md "Rooms (#24)"),
// the room txs the session key signs (fee payer = relayer, see backend/src/rooms/service.ts), the
// sealed-pick bookkeeping and the room event stream.

import {
  fetchMaybeRoom,
  fetchRoyaleSettings,
  findCardSetPda,
  findRoomPda,
  findRoyaleSettingsPda,
  getCreatePrivateRoomInstructionAsync,
  getJoinRoomInstructionAsync,
  getRoyaleCommitInstruction,
  PRIVATE_ROOM_ID_MIN,
  royaleCommitment,
} from "@beagly/client";
import type { CreatePrivateRoomResponse, RoomState, RoomTxResponse, Side } from "@beagly/shared";
import { type Address, address, createNoopSigner, type TransactionSigner } from "@solana/kit";
import { api, room as getRoom } from "@/lib/api";
import { API_URL } from "@/lib/env";
import { rpc } from "@/lib/solana/chain";
import { relayTx, sideCode } from "@/lib/solana/tx";

/** Set 2 is the published Royale set on devnet (contract/CLAUDE.md "Devnet state"). */
const ROYALE_SET_FALLBACK = Number(process.env.NEXT_PUBLIC_ROYALE_SET_ID ?? 2);

// ---------- Settings ----------

export interface RoyaleRules {
  pickSecs: number;
  revealSecs: number;
  roundsMax: number;
  maxPlayers: number;
  feeBps: number;
  /** Allowed entries, base units, zeros dropped. */
  entries: bigint[];
}

let rulesCache: Promise<RoyaleRules> | null = null;

/** `RoyaleSettings` from devnet: the admins' timing and room rules, read once per page. */
export function royaleRules(): Promise<RoyaleRules> {
  rulesCache ??= (async () => {
    const [pda] = await findRoyaleSettingsPda();
    const p = (await fetchRoyaleSettings(rpc, pda, { commitment: "confirmed" })).data.params;
    return {
      pickSecs: Number(p.pickTimeSecs),
      revealSecs: Number(p.revealTimeSecs),
      roundsMax: p.roundsMax,
      maxPlayers: p.maxPlayers,
      feeBps: p.feeBps,
      entries: p.allowedEntries.filter((e) => e > 0n),
    };
  })().catch((e) => {
    rulesCache = null;
    throw e;
  });
  return rulesCache;
}

/** The fee this room takes from the pot when it finishes (`Room.feeBps`), or null if unread. */
export async function roomFeeBps(room: string): Promise<number | null> {
  const r = await fetchMaybeRoom(rpc, address(room), { commitment: "confirmed" });
  return r.exists ? r.data.feeBps : null;
}

// ---------- Routes ----------

const post = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body) });

export const joinRoom = (room: string, tx: string, code?: string) =>
  post<RoomTxResponse>(`/v1/rooms/${room}/join`, code ? { tx, code } : { tx });
export const createPrivateRoom = (tx: string) =>
  post<CreatePrivateRoomResponse>("/v1/rooms/private", { tx });
export const pickRoom = (room: string, tx: string, side: Side, salt: string) =>
  post<RoomTxResponse>(`/v1/rooms/${room}/pick`, { tx, side, salt });

// ---------- Transactions (session key signs, relayer pays) ----------

interface Base {
  session: TransactionSigner;
  relayer: Address;
  playerAccount: Address;
}

/** `join_room` alone. Private rooms need the relayer as cosigner (it checks the code first). */
export async function buildJoinTx(i: Base & { room: string; private: boolean }) {
  const ix = await getJoinRoomInstructionAsync({
    signer: i.session,
    playerAccount: i.playerAccount,
    room: address(i.room),
    ...(i.private ? { cosigner: createNoopSigner(i.relayer) } : {}),
  });
  return relayTx(i.relayer, [ix]);
}

/** A random private room id in [2^63, 2^64): the program refuses anything lower. */
export function privateRoomId(): bigint {
  const b = crypto.getRandomValues(new Uint8Array(8));
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  return PRIVATE_ROOM_ID_MIN | n;
}

/**
 * `create_private_room` + `join_room` of the same player (cosigner = relayer), payer = relayer,
 * for `POST /v1/rooms/private`. The server makes the room code.
 */
export async function buildCreatePrivateTx(
  i: Base & { setId: number; entry: bigint; startTs: number },
) {
  const relayer = createNoopSigner(i.relayer);
  const roomId = privateRoomId();
  const [room] = await findRoomPda({ roomId });
  const [cardSet] = await findCardSetPda(i.setId);
  const create = await getCreatePrivateRoomInstructionAsync({
    signer: i.session,
    payer: relayer,
    playerAccount: i.playerAccount,
    cardSet,
    room,
    roomId,
    entry: i.entry,
    startTs: BigInt(i.startTs),
  });
  const join = await getJoinRoomInstructionAsync({
    signer: i.session,
    playerAccount: i.playerAccount,
    room,
    cosigner: relayer,
  });
  return { tx: await relayTx(i.relayer, [create, join]), room };
}

export const toHex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** `royale_commit` with commitment = royaleCommitment(drawId, playerAccount, side, salt). */
export async function buildPickTx(
  i: Base & { room: string; drawId: string; side: Side; salt: Uint8Array },
) {
  const commitment = royaleCommitment(
    BigInt(i.drawId),
    i.playerAccount,
    sideCode(i.side) as 0 | 1,
    i.salt,
  );
  const ix = getRoyaleCommitInstruction({
    signer: i.session,
    playerAccount: i.playerAccount,
    room: address(i.room),
    commitment,
  });
  return relayTx(i.relayer, [ix]);
}

/** Which Royale set a new private room plays: the one public rooms use, else set 2. */
export const royaleSetId = (publicSetIds: number[]) => publicSetIds[0] ?? ROYALE_SET_FALLBACK;

// ---------- Sealed picks, kept until the round is revealed ----------

export interface StoredPick {
  side: Side;
  salt: string;
  /** Round number in play when the pick was sealed (`RoomState.round`). */
  round: number;
}

const pickKey = (room: string, drawId: string) => `beagly:royale-pick:v1:${room}:${drawId}`;

export function savePick(room: string, drawId: string, pick: StoredPick) {
  try {
    localStorage.setItem(pickKey(room, drawId), JSON.stringify(pick));
  } catch {
    // Private mode: the pick still went through; only "your pick" on reload is lost.
  }
}

export function readPick(room: string, drawId: string): StoredPick | null {
  try {
    const v = localStorage.getItem(pickKey(room, drawId));
    return v ? (JSON.parse(v) as StoredPick) : null;
  } catch {
    return null;
  }
}

export function forgetPick(room: string, drawId: string) {
  try {
    localStorage.removeItem(pickKey(room, drawId));
  } catch {
    // nothing to clean
  }
}

// ---------- Live room state ----------

export type Transport = "connecting" | "live" | "polling";

/**
 * Follows a room: the SSE stream `GET /v1/rooms/:address/events` (event `room` = RoomState), and
 * polling `GET /v1/rooms/:address` every 2 s when the stream fails or ends. Returns a stop function.
 */
export function followRoom(
  room: string,
  on: {
    state: (s: RoomState) => void;
    error: (e: unknown) => void;
    transport: (t: Transport) => void;
  },
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let es: EventSource | null = null;
  let last: RoomState | null = null;
  const ended = () => last?.status === "finished" || last?.status === "cancelled";

  const take = (s: RoomState) => {
    last = s;
    on.state(s);
  };

  const poll = async () => {
    if (stopped) return;
    try {
      take((await getRoom(room)).room);
    } catch (e) {
      on.error(e);
    }
    if (!stopped && !ended()) timer = setTimeout(poll, 2000);
  };

  const fallBack = () => {
    es?.close();
    es = null;
    if (stopped || ended() || timer) return;
    on.transport("polling");
    void poll();
  };

  // Safety net: a read every 3 s even while the stream is open. A stream behind a proxy can stay
  // open yet deliver nothing (buffered), and then the screen would keep showing an old room (a
  // join that never shows up). Taking the same state twice changes nothing.
  const safety = setInterval(() => {
    if (stopped || ended()) return;
    getRoom(room)
      .then((r) => {
        if (!stopped) take(r.room);
      })
      .catch(() => {
        // The stream or the next read will try again.
      });
  }, 3000);

  if (typeof EventSource === "undefined") fallBack();
  else {
    on.transport("connecting");
    es = new EventSource(`${API_URL}/v1/rooms/${room}/events`);
    es.addEventListener("open", () => on.transport("live"));
    es.addEventListener("room", (ev) => {
      try {
        take(JSON.parse((ev as MessageEvent<string>).data) as RoomState);
        on.transport("live");
      } catch (e) {
        on.error(e);
      }
    });
    // The stream ends with the room, a 4xx (rate limit, unknown room) or a network drop.
    es.addEventListener("error", fallBack);
  }

  return () => {
    stopped = true;
    es?.close();
    clearInterval(safety);
    if (timer) clearTimeout(timer);
  };
}

// ---------- Rooms this player is in (this browser) ----------

/** A room the player created or joined here; private rooms keep their code for the link. */
export interface MyRoom {
  address: string;
  code: string | null;
  /** Unix seconds it was remembered. */
  at: number;
}

const myKey = (wallet: string) => `beagly:royale:mine:v1:${wallet}`;

/**
 * Rooms this wallet created or joined in this browser, newest first. The backend has no list of a
 * player's rooms, so the lobby finds its way back to a private room through this.
 */
export function readMyRooms(wallet: string): MyRoom[] {
  try {
    return JSON.parse(localStorage.getItem(myKey(wallet)) ?? "[]") as MyRoom[];
  } catch {
    return [];
  }
}

export function rememberMyRoom(wallet: string, address: string, code: string | null) {
  try {
    const rest = readMyRooms(wallet).filter((r) => r.address !== address);
    const prev = readMyRooms(wallet).find((r) => r.address === address);
    const next: MyRoom = {
      address,
      code: code ?? prev?.code ?? null,
      at: Math.floor(Date.now() / 1000),
    };
    localStorage.setItem(myKey(wallet), JSON.stringify([next, ...rest].slice(0, 20)));
  } catch {
    // Storage off: the lobby simply cannot list it.
  }
}

export function forgetMyRoom(wallet: string, address: string) {
  try {
    localStorage.setItem(
      myKey(wallet),
      JSON.stringify(readMyRooms(wallet).filter((r) => r.address !== address)),
    );
  } catch {
    // Nothing to do.
  }
}
