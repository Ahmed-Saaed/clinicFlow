import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "ClinicFlow",
  description:
    "Administrative operations platform for small private clinics in Egypt.",
};

/**
 * Root HTML layout for ClinicFlow.
 *
 * Bilingual Arabic RTL and English LTR locale routing will be added when
 * Feature 4 (Design system & UI foundation) introduces next-intl and design.md.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
