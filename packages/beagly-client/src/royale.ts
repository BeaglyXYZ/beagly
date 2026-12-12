// Battle Royale sealed picks: commitment = picks_hash(room.drawId, player_account, side, salt).
import { picksHash } from "@beagly/shared";
import { type Address, getAddressEncoder } from "@solana/kit";

/** 32 random bytes; keep it until the pick is revealed. */
export const randomSalt = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32));

/**
 * Commitment for `royale_commit`. `drawId` is `Room.drawId` of the current round and
 * `playerAccount` the player's PlayerAccount PDA (not the wallet). `side`: 0 = RUN, 1 = RUG.
 */
export const royaleCommitment = (
  drawId: bigint,
  playerAccount: Address,
  side: 0 | 1,
  salt: Uint8Array,
): Uint8Array =>
  picksHash(drawId, new Uint8Array(getAddressEncoder().encode(playerAccount)), side, salt);

/**
 * Room ids below this value belong to `schedule_room` (the backend's scheduled rooms), ids at or
 * above it to `create_private_room`; the program refuses anything else with `RoomIdOutOfRange`.
 * Same value as `PRIVATE_ROOM_ID_MIN` in contract/programs/beagly/src/constants.rs (2^63). Kept
 * here, not in the IDL, because Codama would round a u64 constant this large.
 */
export const PRIVATE_ROOM_ID_MIN = 1n << 63n;

/** Room masks: bit i is player i. */
export const isSet = (mask: number, index: number): boolean => ((mask >>> index) & 1) === 1;
