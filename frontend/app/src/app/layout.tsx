import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { DevPanel } from "@/components/dev/dev-panel";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Beagly: rug or run?",
  description:
    "A RUG/RUN prediction market on real Solana tokens. Learn to spot rugs for free in Practice.",
  icons: { icon: "/logo.svg" },
};

export const viewport: Viewport = {
  themeColor: "#0d0e12",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-dvh">
        {children}
        {/* Dev only: compare design options. Never in a production build. */}
        {process.env.NODE_ENV === "development" && <DevPanel />}
      </body>
    </html>
  );
}
