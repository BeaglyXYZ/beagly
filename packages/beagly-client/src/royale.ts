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

/** Room masks: bit i is player i. */
export const isSet = (mask: number, index: number): boolean => ((mask >>> index) & 1) === 1;
