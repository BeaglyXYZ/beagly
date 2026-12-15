import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { PHONE_HEIGHT } from "@/components/phone-frame/phone-height";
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

const PHONE_ZOOM_SCRIPT = `try{document.documentElement.style.setProperty("--phone-zoom",String(Math.floor(Math.min(1,innerHeight/${PHONE_HEIGHT})*1000)/1000))}catch(e){}`;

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
        {/* Sizes the framed phone (components/phone-frame) before the first paint, so a reload
            does not show it full size and then shrink it. Same formula as PhoneZoom. */}
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed inline script, no input
          dangerouslySetInnerHTML={{ __html: PHONE_ZOOM_SCRIPT }}
        />
      </head>
      <body className="min-h-dvh">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
