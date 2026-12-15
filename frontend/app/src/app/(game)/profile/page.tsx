import type { Metadata } from "next";
import { ProfileScreen } from "@/components/wallet/profile-screen";

export const metadata: Metadata = { title: "Profile: Beagly" };

/** Profile (#58): balance, deposit + session key, withdraw, test tUSDC faucet, account. */
export default function ProfilePage() {
  return <ProfileScreen />;
}
