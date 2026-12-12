// The Daily Challenge pick transaction: one SPL Memo instruction signed by the player, nothing
// else. It moves no tokens and no SOL beyond the devnet network fee, and it timestamps the pick on
// Solana before the reveal, which a signed message (spec v2.4 `message`) cannot do.
//
// Legacy message format: the Actions spec has clients deserialize with web3.js `Transaction`, and
// every Blink client and wallet accepts legacy. Nothing here needs lookup tables or v1.
import { createHash } from "node:crypto";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstruction,
  compileTransaction,
  createTransactionMessage,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  type Blockhash as KitBlockhash,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import type { Blockhash } from "./onchain.ts";
import { MEMO_PROGRAM_ID } from "./spec.ts";

export type Side = "rug" | "run";

export interface PickInput {
  account: string;
  day: string;
  setId: number;
  leafIndex: number;
  /** Set root, 32 bytes hex. */
  root: string;
  side: Side;
}

const u32le = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

/**
 * sha256("beagly:daily-pick:v1" || day || set_id u32 LE || leaf u32 LE || root || account ||
 * side byte (1 = RUG, 0 = RUN)). Binds the memo to this player and this card, so a memo copied
 * to another wallet or another day does not verify.
 */
export function pickCommitment(p: PickInput): string {
  return createHash("sha256")
    .update("beagly:daily-pick:v1")
    .update(p.day)
    .update(u32le(p.setId))
    .update(u32le(p.leafIndex))
    .update(Buffer.from(p.root, "hex"))
    .update(Uint8Array.from(getAddressEncoder().encode(address(p.account))))
    .update(Uint8Array.of(p.side === "rug" ? 1 : 0))
    .digest("hex");
}

/** `beagly:daily:v1|<day>|<set>|<leaf>|<RUG or RUN>|<commitment>` */
export const pickMemo = (p: PickInput) =>
  ["beagly:daily:v1", p.day, p.setId, p.leafIndex, p.side.toUpperCase(), pickCommitment(p)].join(
    "|",
  );

/** Unsigned, base64 wire transaction with the player as fee payer and only signer. */
export function buildPickTransaction(p: PickInput, lifetime: Blockhash): string {
  const player = address(p.account) as Address;
  const memo = {
    programAddress: address(MEMO_PROGRAM_ID),
    accounts: [{ address: player, role: AccountRole.READONLY_SIGNER }],
    data: new TextEncoder().encode(pickMemo(p)),
  };
  const message = pipe(
    createTransactionMessage({ version: "legacy" }),
    (m) => setTransactionMessageFeePayer(player, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        {
          blockhash: lifetime.blockhash as KitBlockhash,
          lastValidBlockHeight: lifetime.lastValidBlockHeight,
        },
        m,
      ),
    (m) => appendTransactionMessageInstruction(memo, m),
  );
  return getBase64EncodedWireTransaction(compileTransaction(message));
}
