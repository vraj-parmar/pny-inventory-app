import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";

import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "PNY Inventory",
  description: "Props and costumes for the Paris Community Festival",
  // Installable to a home screen so volunteers open it like an app.
  appleWebApp: { capable: true, title: "PNY Inventory", statusBarStyle: "default" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Deliberately NOT maximumScale: 1 — disabling zoom breaks accessibility for
  // anyone who needs to enlarge text, and the iOS focus-zoom problem is solved
  // in CSS instead.
  themeColor: "#0b3b8c",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-GB">
      <body className={`${inter.variable} antialiased`}>{children}</body>
    </html>
  );
}
