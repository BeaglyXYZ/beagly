import type { Metadata } from "next";
import { QuickGame } from "@/components/quick/quick-game";

export const metadata: Metadata = { title: "Quick: Beagly" };

/**
 * Quick mode: predict RUG or RUN with test tUSDC against the house, settled on Solana. The screen
 * is always the game; until the player can play, a sheet over it walks through connect, get
 * test tUSDC and deposit.
 */
export default function QuickPage() {
  return <QuickGame />;
}
