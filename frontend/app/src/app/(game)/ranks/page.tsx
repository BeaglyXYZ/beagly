import type { Metadata } from "next";
import { RanksScreen } from "@/components/ranks/ranks-screen";

export const metadata: Metadata = { title: "Ranks: Beagly" };

/** Ranks (#37): the player's progress and the leaderboard. */
export default function RanksPage() {
  return <RanksScreen />;
}
