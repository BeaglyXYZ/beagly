import { type Address, address, type Rpc, type SolanaRpcApi } from "@solana/kit";

export const CLOCK_SYSVAR: Address = address("SysvarC1ock11111111111111111111111111111111");

export function decodeClock(data: Uint8Array): { slot: bigint; now: number } {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { slot: v.getBigUint64(0, true), now: Number(v.getBigInt64(32, true)) };
}

export async function chainClock(rpc: Rpc<SolanaRpcApi>) {
  const acc = await rpc
    .getAccountInfo(CLOCK_SYSVAR, { encoding: "base64", commitment: "confirmed" })
    .send();
  if (!acc.value) throw new Error("no clock sysvar");
  return decodeClock(new Uint8Array(Buffer.from(acc.value.data[0], "base64")));
}
