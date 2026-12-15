import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ServiceWorker } from "@/components/service-worker";
import { PREFS_KEY } from "@/lib/prefs-key";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  // Absolute URLs for shared links (production: https://app.beagly.xyz).
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: "Beagly: rug or run?",
  description:
    "A RUG/RUN prediction market on real Solana tokens. Learn to spot rugs for free in Practice.",
  icons: { icon: "/logo.svg", apple: "/icons/apple-touch-icon.png" },
  // Installed on an iPhone home screen: full screen, light status bar text over the dark app.
  appleWebApp: { capable: true, title: "Beagly", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#0d0e12",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* Applies the Reduce motion choice (lib/prefs.ts) before the first paint. */}
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed inline script, no input
          dangerouslySetInnerHTML={{
            __html: `try{if(JSON.parse(localStorage.getItem("${PREFS_KEY}")||"{}").reduceMotion)document.documentElement.dataset.motion="reduce"}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-dvh">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
