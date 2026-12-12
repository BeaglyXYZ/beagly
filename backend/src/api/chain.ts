import {
  BEAGLY_PROGRAM_ADDRESS,
  DealStatus,
  fetchMaybeQuickDeal,
  fetchMaybeRoom,
  findCardSetPda,
  RoomStatus,
} from "@beagly/client";
import { type Address, address, createSolanaRpc } from "@solana/kit";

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
      const acc = await fetchMaybeQuickDeal(rpc, addr, { commitment: "confirmed" });
      if (!acc.exists || acc.programAddress !== program) return null;
      const d = acc.data;
      return {
        cardSet: d.cardSet,
        status: d.status === DealStatus.Dealt ? "Dealt" : "AwaitingDraw",
        count: d.count,
        cards: [...d.cards],
        predictedMask: d.predictedMask,
        expiresAt: Number(d.expiresAt),
      };
    },
    room(a) {
      const hit = rooms.get(a);
      if (hit && Date.now() - hit.at < roomTtlMs) return hit.v;
      const v = (async (): Promise<RoomView | null> => {
        const addr = toAddress(a);
        if (!addr) return null;
        const acc = await fetchMaybeRoom(rpc, addr, { commitment: "confirmed" });
        if (!acc.exists || acc.programAddress !== program) return null;
        const r = acc.data;
        return {
          cardSet: r.cardSet,
          status: RoomStatus[r.status] as RoomView["status"],
          round: r.round,
          card: r.card,
          startTs: Number(r.startTs),
          pickDeadline: Number(r.pickDeadline),
          revealDeadline: Number(r.revealDeadline),
        };
      })();
      rooms.set(a, { at: Date.now(), v });
      if (rooms.size > 10_000) rooms.clear();
      return v;
    },
  };
}
