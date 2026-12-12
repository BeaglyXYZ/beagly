import {
  BEAGLY_PROGRAM_ADDRESS,
  DealStatus,
  findCardSetPda,
  getQuickDealDecoder,
  getQuickDealSize,
  getRoomDecoder,
  getRoomSize,
  QUICK_DEAL_DISCRIMINATOR,
  ROOM_DISCRIMINATOR,
  RoomStatus,
} from "@beagly/client";
import {
  type Address,
  address,
  createSolanaRpc,
  fetchEncodedAccount,
  type MaybeEncodedAccount,
  type ReadonlyUint8Array,
} from "@solana/kit";

export interface DealView {
  cardSet: string;
  status: "AwaitingDraw" | "Dealt";
  count: number;
  cards: number[];
  predictedMask: number;
  expiresAt: number;
}

export interface RoomView {
  cardSet: string;
  status: "Open" | "AwaitingDraw" | "Picking" | "Finished" | "Cancelled";
  round: number;
  card: number;
  startTs: number;
  pickDeadline: number;
  revealDeadline: number;
}

export interface ChainReader {
  quickDeal(addr: string): Promise<DealView | null>;
  room(addr: string): Promise<RoomView | null>;
}

const pdaCache = new Map<string, Promise<string>>();

export function cardSetAddress(setId: number, programId: string): Promise<string> {
  const key = `${programId}:${setId}`;
  let p = pdaCache.get(key);
  if (!p) {
    p = findCardSetPda(setId, address(programId)).then(([a]) => a as string);
    pdaCache.set(key, p);
  }
  return p;
}

const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function toAddress(a: string): Address | null {
  if (!BASE58_ADDRESS.test(a)) return null;
  try {
    return address(a);
  } catch {
    return null;
  }
}

function ownData(
  acc: MaybeEncodedAccount,
  program: Address,
  discriminator: ReadonlyUint8Array,
  size: number,
): ReadonlyUint8Array | null {
  if (!acc.exists || acc.programAddress !== program || acc.data.length < size) return null;
  for (let i = 0; i < discriminator.length; i++) if (acc.data[i] !== discriminator[i]) return null;
  return acc.data;
}

export function dealView(acc: MaybeEncodedAccount, program: Address): DealView | null {
  const data = ownData(acc, program, QUICK_DEAL_DISCRIMINATOR, getQuickDealSize());
  if (!data) return null;
  const d = getQuickDealDecoder().decode(data);
  return {
    cardSet: d.cardSet,
    status: d.status === DealStatus.Dealt ? "Dealt" : "AwaitingDraw",
    count: d.count,
    cards: [...d.cards],
    predictedMask: d.predictedMask,
    expiresAt: Number(d.expiresAt),
  };
}

export function roomView(acc: MaybeEncodedAccount, program: Address): RoomView | null {
  const data = ownData(acc, program, ROOM_DISCRIMINATOR, getRoomSize());
  if (!data) return null;
  const r = getRoomDecoder().decode(data);
  const status = RoomStatus[r.status] as RoomView["status"] | undefined;
  if (!status) return null;
  return {
    cardSet: r.cardSet,
    status,
    round: r.round,
    card: r.card,
    startTs: Number(r.startTs),
    pickDeadline: Number(r.pickDeadline),
    revealDeadline: Number(r.revealDeadline),
  };
}

export function rpcChainReader(
  rpcUrl: string,
  programId: string = BEAGLY_PROGRAM_ADDRESS,
  roomTtlMs = 1000,
): ChainReader {
  const rpc = createSolanaRpc(rpcUrl);
  const program = address(programId);
  const rooms = new Map<string, { at: number; v: Promise<RoomView | null> }>();
  return {
    async quickDeal(a) {
      const addr = toAddress(a);
      if (!addr) return null;
      return dealView(await fetchEncodedAccount(rpc, addr, { commitment: "confirmed" }), program);
    },
    room(a) {
      const hit = rooms.get(a);
      if (hit && Date.now() - hit.at < roomTtlMs) return hit.v;
      const v = (async (): Promise<RoomView | null> => {
        const addr = toAddress(a);
        if (!addr) return null;
        return roomView(await fetchEncodedAccount(rpc, addr, { commitment: "confirmed" }), program);
      })();
      rooms.set(a, { at: Date.now(), v });
      if (rooms.size > 10_000) rooms.clear();
      return v;
    },
  };
}
