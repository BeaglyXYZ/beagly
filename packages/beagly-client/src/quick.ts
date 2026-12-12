// Quick payout math, identical to `quick_payout` in contract/programs/beagly/src/state/quick.rs.
import { SIDE_RUG } from "./generated/index.ts";

const BPS = 10_000n;

/** Gross amount credited for a right prediction: `stake × (1 − h) / p_side`, rounded down. */
export const quickPayout = (
  stake: bigint,
  side: number,
  pRugBps: number,
  houseEdgeBps: number,
): bigint => {
  const pSide = side === SIDE_RUG ? BigInt(pRugBps) : BPS - BigInt(pRugBps);
  if (pSide <= 0n) throw new Error("side share must be positive");
  return (stake * (BPS - BigInt(houseEdgeBps))) / pSide;
};

/** Multiplier `(1 − h) / p_side` as a float, for display only. */
export const quickMultiplier = (side: number, pRugBps: number, houseEdgeBps: number): number => {
  const pSide = side === SIDE_RUG ? pRugBps : 10_000 - pRugBps;
  return (10_000 - houseEdgeBps) / pSide;
};
