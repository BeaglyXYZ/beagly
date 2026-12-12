import {
  CLOSE_QUICK_DEAL_DISCRIMINATOR,
  getCloseQuickDealInstruction,
  getQuickPredictInstructionAsync,
  getQuickRequestDealInstructionAsync,
  QUICK_PREDICT_DISCRIMINATOR,
  QUICK_REQUEST_DEAL_DISCRIMINATOR,
} from "@beagly/client";
import {
  type AccountRole,
  type Address,
  createNoopSigner,
  type Instruction,
  isSignerRole,
  mergeRoles,
  AccountRole as Role,
} from "@solana/kit";

export interface PredictArgs {
  signer: Address;
  playerAccount: Address;
  quickDeal: Address;
  cardSet: Address;
  houseToken: Address;
  cardIndex: number;
  side: number;
}

export const expectedQuickPredict = (a: PredictArgs): Promise<Instruction> =>
  getQuickPredictInstructionAsync({
    signer: createNoopSigner(a.signer),
    houseToken: a.houseToken,
    playerAccount: a.playerAccount,
    quickDeal: a.quickDeal,
    cardSet: a.cardSet,
    cardIndex: a.cardIndex,
    side: a.side,
  });

export interface RequestDealArgs {
  signer: Address;
  relayer: Address;
  playerAccount: Address;
  cardSet: Address;
  quickDeal: Address;
  count: number;
}

export const expectedRequestDeal = (a: RequestDealArgs): Promise<Instruction> =>
  getQuickRequestDealInstructionAsync({
    signer: createNoopSigner(a.signer),
    payer: createNoopSigner(a.relayer),
    playerAccount: a.playerAccount,
    cardSet: a.cardSet,
    quickDeal: a.quickDeal,
    count: a.count,
  });

export const expectedCloseDeal = (a: {
  signer: Address;
  relayer: Address;
  playerAccount: Address;
  quickDeal: Address;
}): Instruction =>
  getCloseQuickDealInstruction({
    signer: createNoopSigner(a.signer),
    playerAccount: a.playerAccount,
    quickDeal: a.quickDeal,
    rentPayer: a.relayer,
  });

const startsWith = (data: Uint8Array | undefined, prefix: Uint8Array) =>
  !!data && data.length >= prefix.length && prefix.every((b, i) => data[i] === b);

export const isPredict = (ix: Instruction) =>
  startsWith(ix.data as Uint8Array, QUICK_PREDICT_DISCRIMINATOR as Uint8Array);
export const isRequestDeal = (ix: Instruction) =>
  startsWith(ix.data as Uint8Array, QUICK_REQUEST_DEAL_DISCRIMINATOR as Uint8Array);
export const isCloseDeal = (ix: Instruction) =>
  startsWith(ix.data as Uint8Array, CLOSE_QUICK_DEAL_DISCRIMINATOR as Uint8Array);

export const account = (ix: Instruction, i: number): Address | null =>
  (ix.accounts?.[i]?.address as Address | undefined) ?? null;

const sameBytes = (a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined) =>
  (a?.length ?? 0) === (b?.length ?? 0) &&
  Array.from(a ?? []).every((x, i) => x === (b as ArrayLike<number>)[i]);

export function matchInstructions(
  received: Instruction[],
  expected: Instruction[],
  feePayer: Address,
  signers: Address[],
): boolean {
  if (received.length !== expected.length) return false;
  const roles = new Map<Address, AccountRole>([[feePayer, Role.WRITABLE_SIGNER]]);
  for (const e of expected)
    for (const a of e.accounts ?? [])
      roles.set(a.address, mergeRoles(roles.get(a.address) ?? Role.READONLY, a.role));
  const expectedSigners = [...roles]
    .filter(([a, r]) => a !== feePayer && isSignerRole(r))
    .map(([a]) => a)
    .sort();
  if (expectedSigners.join() !== [...signers].sort().join()) return false;
  return received.every((r, i) => {
    const e = expected[i] as Instruction;
    if (r.programAddress !== e.programAddress || !sameBytes(r.data, e.data)) return false;
    const ra = r.accounts ?? [];
    const ea = e.accounts ?? [];
    return (
      ra.length === ea.length &&
      ra.every((a, j) => a.address === ea[j]?.address && a.role === roles.get(a.address))
    );
  });
}
