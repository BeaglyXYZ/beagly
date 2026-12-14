import type { Metadata } from "next";
import { RoyaleLobby } from "@/components/royale/lobby";

export const metadata: Metadata = { title: "Battle Royale: Beagly" };

/** Battle Royale (#34): public rooms, private rooms by code, create a private room. */
export default function RoyalePage() {
  return <RoyaleLobby />;
}
