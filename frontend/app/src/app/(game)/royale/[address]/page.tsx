import type { Metadata } from "next";
import { RoyaleRoom } from "@/components/royale/room-screen";

export const metadata: Metadata = { title: "Battle Royale room: Beagly" };

/**
 * Rendered per request (any room address), so it cannot prerender instantly: AppNav in the (game)
 * layout reads usePathname() outside a Suspense boundary.
 */
export const instant = false;

/** One Battle Royale room, live. `?code=` carries a private room's code from an invite link. */
export default async function RoyaleRoomPage({
  params,
  searchParams,
}: PageProps<"/royale/[address]">) {
  const { address } = await params;
  const { code } = await searchParams;
  return <RoyaleRoom address={address} code={typeof code === "string" ? code : null} />;
}
