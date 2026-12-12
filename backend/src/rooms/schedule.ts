import { randomBytes } from "node:crypto";
import { PRIVATE_ROOM_ID_MIN } from "@beagly/client";

export { PRIVATE_ROOM_ID_MIN };

export const isPrivateRoomId = (id: bigint) => id >= PRIVATE_ROOM_ID_MIN;

export function randomPublicRoomId(): bigint {
  for (;;) {
    const id = randomBytes(8).readBigUInt64BE() & (PRIVATE_ROOM_ID_MIN - 1n);
    if (id > 0n) return id;
  }
}

export interface ScheduleSettings {
  allowedEntries: bigint[];
  minLeadSecs: number;
  maxLeadSecs: number;
}

export interface Planned {
  entry: bigint;
  startTs: number;
  roomId: bigint;
}

const MIN_LOBBY_SECS = 300;

export function roomsToSchedule(o: {
  now: number;
  everySecs: number;
  entries: bigint[];
  settings: ScheduleSettings;
  upcoming: { entry: bigint; startTs: number }[];
}): Planned[] {
  const earliest = o.now + Math.max(o.settings.minLeadSecs, MIN_LOBBY_SECS);
  const startTs = Math.ceil(earliest / o.everySecs) * o.everySecs;
  if (startTs > o.now + o.settings.maxLeadSecs) return [];
  const plan: Planned[] = [];
  for (const entry of o.entries) {
    const index = o.settings.allowedEntries.indexOf(entry);
    if (entry <= 0n || index < 0) continue;
    if (o.upcoming.some((u) => u.entry === entry && u.startTs > o.now)) continue;
    plan.push({ entry, startTs, roomId: randomPublicRoomId() });
  }
  return plan;
}
