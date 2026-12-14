import { redirect } from "next/navigation";

/** The app opens straight on Practice; first-time players get the how-to-play tour there. */
export default function Home() {
  redirect("/play");
}
