import type { MetadataRoute } from "next";

/** The web app manifest: Beagly installs to the home screen and opens without the browser bar. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Beagly",
    short_name: "Beagly",
    description:
      "A RUG/RUN prediction market on real Solana tokens. Learn to spot rugs for free in Practice.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    // --background in globals.css.
    background_color: "#0d0e12",
    theme_color: "#0d0e12",
    categories: ["games", "education"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
