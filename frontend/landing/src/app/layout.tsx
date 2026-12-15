import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const title = "Beagly: rug or run?";
const description =
  "Beagly is a RUG/RUN prediction market on real Solana tokens. Learn to spot rugs for free in Practice.";

// The Open Graph and Twitter images come from opengraph-image.png and twitter-image.png in this folder.
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3001"),
  title,
  description,
  icons: { icon: "/logo.svg" },
  openGraph: {
    type: "website",
    siteName: "Beagly",
    title,
    description,
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
};

export const viewport: Viewport = {
  themeColor: "#0d0e12",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
