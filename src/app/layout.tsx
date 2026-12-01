import type { Metadata, Viewport } from "next";
import { DM_Sans, Plus_Jakarta_Sans } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "@/styles/tokens.css";
import "./globals.css";
import { ExportBlockedNotice } from "@/components/ExportBlockedNotice";
import { ReliabilityTelemetry } from "@/components/ReliabilityTelemetry";
import { getSiteUrl } from "@/lib/site-url";

const body = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-body",
});

const display = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  display: "swap",
  variable: "--font-display",
});

const siteUrl = getSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "PDFMantra - Smart PDF Workspace",
    template: "%s | PDFMantra",
  },
  description:
    "PDFMantra is a modern PDF workspace for editing, signing, highlighting, organizing, converting, and preparing documents online.",
  keywords: [
    "PDF editor",
    "edit PDF",
    "sign PDF",
    "highlight PDF",
    "PDF tools",
    "compress PDF",
    "merge PDF",
    "split PDF",
    "PDFMantra",
  ],
  applicationName: "PDFMantra",
  creator: "PDFMantra",
  publisher: "PDFMantra",
  verification: {
    google: "ZLJyGy3l5VBH6-AK-RcwZJ6CSQmzHDJV4BAMVo_JZuw",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  openGraph: {
    title: "PDFMantra - Smart PDF Workspace",
    description:
      "Modern PDF tools for editing, signing, highlighting, and document workflows.",
    url: siteUrl,
    siteName: "PDFMantra",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "PDFMantra - Smart PDF Workspace",
    description:
      "Modern PDF tools for editing, signing, highlighting, and document workflows.",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#6550e8",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable}`}>
      <body className="min-h-screen bg-[var(--bg-base)] text-[var(--text-primary)] antialiased">
        <ReliabilityTelemetry />
        {children}
        <ExportBlockedNotice />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
