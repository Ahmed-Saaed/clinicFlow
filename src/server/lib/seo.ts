import type { Metadata } from "next";
import type { AppLocale } from "@/i18n/routing";
import { getPublicSiteUrl } from "@/server/lib/env";

interface BuildPublicMetadataInput {
  locale: AppLocale;
  /** Locale-less pathname such as `""`, `"/privacy"`, or `"/terms"`. */
  pathname: "" | "/privacy" | "/terms";
  title: string;
  description: string;
}

/**
 * Builds complete, localized Next.js `Metadata` for public marketing and legal
 * routes: canonical URL, `hreflang` alternates (`ar`, `en`, `x-default`),
 * Open Graph (`ar_EG` / `en_US`), and Twitter summary large image cards.
 */
export function buildPublicMetadata({
  locale,
  pathname,
  title,
  description,
}: BuildPublicMetadataInput): Metadata {
  const siteUrl = getPublicSiteUrl();
  const suffix = pathname === "" ? "" : pathname;
  const arUrl = `${siteUrl}/ar${suffix}`;
  const enUrl = `${siteUrl}/en${suffix}`;
  const canonicalUrl = locale === "ar" ? arUrl : enUrl;

  return {
    metadataBase: new URL(siteUrl),
    title,
    description,
    alternates: {
      canonical: canonicalUrl,
      languages: {
        ar: arUrl,
        en: enUrl,
        "x-default": arUrl,
      },
    },
    openGraph: {
      type: "website",
      siteName: "ClinicFlow",
      locale: locale === "ar" ? "ar_EG" : "en_US",
      alternateLocale: locale === "ar" ? ["en_US"] : ["ar_EG"],
      url: canonicalUrl,
      title,
      description,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
    robots: {
      index: true,
      follow: true,
    },
  };
}
