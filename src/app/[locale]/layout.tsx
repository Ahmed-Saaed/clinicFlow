import type { Metadata } from "next";
import { IBM_Plex_Sans, IBM_Plex_Sans_Arabic } from "next/font/google";
import { hasLocale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Direction } from "radix-ui";
import type { ReactNode } from "react";
import { IntlProvider } from "@/components/providers/intl-provider";
import { Toaster } from "@/components/ui/sonner";
import { getLocaleDirection, routing, type AppLocale } from "@/i18n/routing";
import { CLINIC_TIMEZONE } from "@/lib/format/time";
import "@/app/globals.css";

const ibmPlexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-arabic",
  display: "swap",
});

const ibmPlexLatin = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ibm-plex-latin",
  display: "swap",
});

interface LocaleLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * Generates static params for both supported locales (`/ar` and `/en`).
 */
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

/**
 * Generates localized `<title>` and `<meta name="description">` per locale.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: AppLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;

  const tCommon = await getTranslations({
    locale: resolvedLocale,
    namespace: "common",
  });

  return {
    title: tCommon("metadataTitle"),
    description: tCommon("metadataDescription"),
  };
}

/**
 * Single root HTML shell for ClinicFlow.
 *
 * Attaches both IBM Plex font variables to `<html>` alongside `lang` and `dir`
 * so Radix Portals (`Dialog`, `Sheet`, `Select`, `DropdownMenu`, `Toaster`)
 * automatically inherit the active locale typography and RTL direction.
 */
export default async function LocaleLayout({ children, params }: LocaleLayoutProps) {
  const { locale } = await params;

  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  setRequestLocale(locale);

  const dir = getLocaleDirection(locale);
  const messages = await getMessages();

  return (
    <html
      lang={locale}
      dir={dir}
      className={`${ibmPlexArabic.variable} ${ibmPlexLatin.variable}`}
    >
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        <Direction.DirectionProvider dir={dir}>
          <IntlProvider locale={locale} messages={messages} timeZone={CLINIC_TIMEZONE}>
            {children}
            <Toaster
              dir={dir}
              position={dir === "rtl" ? "bottom-left" : "bottom-right"}
            />
          </IntlProvider>
        </Direction.DirectionProvider>
      </body>
    </html>
  );
}
