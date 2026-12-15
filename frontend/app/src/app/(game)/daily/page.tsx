import type { Metadata } from "next";
import { DailyScreen } from "@/components/daily/daily-screen";

export const metadata: Metadata = {
  title: "Daily Challenge: Beagly",
  description: "One real Solana token a day, the same card for everyone. RUG or RUN?",
};

/** Daily Challenge (#37): today's card, the pick as a devnet memo, yesterday's answer. */
export default function DailyPage() {
  return <DailyScreen />;
}
