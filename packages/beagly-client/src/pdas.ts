// PDA finders Codama cannot derive (their seeds read fields of other accounts).
import {
  type Address,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  getU32Encoder,
  getU64Encoder,
  type ProgramDerivedAddress,
} from "@solana/kit";
import { BEAGLY_PROGRAM_ADDRESS, CARD_SET_SEED, QUICK_DEAL_SEED } from "./generated/index.ts";

/** The SlotHashes sysvar, passed to `quick_draw` and `royale_draw`. */
export const SLOT_HASHES_SYSVAR = address("SysvarS1otHashes111111111111111111111111111");

/** `["card_set", set_id u32 LE]` */
export const findCardSetPda = (
  setId: number,
  programAddress: Address = BEAGLY_PROGRAM_ADDRESS,
): Promise<ProgramDerivedAddress> =>
  getProgramDerivedAddress({
    programAddress,
    seeds: [CARD_SET_SEED, getU32Encoder().encode(setId)],
  });

/** `["quick_deal", player_account, seq u64 LE]`; `seq` is `PlayerAccount.dealSeq` at request time. */
export const findQuickDealPda = (
  playerAccount: Address,
  seq: bigint | number,
  programAddress: Address = BEAGLY_PROGRAM_ADDRESS,
): Promise<ProgramDerivedAddress> =>
  getProgramDerivedAddress({
    programAddress,
    seeds: [
      QUICK_DEAL_SEED,
      getAddressEncoder().encode(playerAccount),
      getU64Encoder().encode(seq),
    ],
  });
