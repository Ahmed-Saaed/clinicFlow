import { defineRouting } from "next-intl/routing";

/**
 * Central locale routing configuration for ClinicFlow.
 *
 * Arabic (`ar`, RTL) is the default locale. Every non-API route carries an
 * explicit locale prefix (`/ar/...` or `/en/...`) and remembers the user's
 * choice in the `NEXT_LOCALE` cookie.
 */
export const routing = defineRouting({
  locales: ["ar", "en"],
  defaultLocale: "ar",
  localePrefix: "always",
  localeCookie: {
    name: "NEXT_LOCALE",
  },
});

export type AppLocale = (typeof routing.locales)[number];

/**
 * Returns the HTML text direction for a supported locale.
 */
export function getLocaleDirection(locale: AppLocale): "rtl" | "ltr" {
  return locale === "ar" ? "rtl" : "ltr";
}
