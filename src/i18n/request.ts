import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { CLINIC_TIMEZONE } from "@/lib/format/time";
import { logger } from "@/server/lib/logger";

/**
 * Formats a loud missing translation marker so absent keys are caught immediately
 * during development and QA instead of silently falling back to another language.
 */
export function formatMissingTranslationKey(
  namespace: string | undefined,
  key: string
): string {
  const fullKey = [namespace, key].filter(Boolean).join(".");
  return `[MISSING: ${fullKey}]`;
}

/**
 * Server-side next-intl request configuration.
 *
 * Loads the active locale dictionary, sets `Africa/Cairo` as the default formatting
 * timezone, logs missing keys without PII, and never falls back to another language.
 */
export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;

  const messages = (await import(`../../messages/${locale}.json`)).default;

  return {
    locale,
    messages,
    timeZone: CLINIC_TIMEZONE,
    onError(error) {
      logger.warn({ code: error.code, locale }, "i18n translation error encountered");
    },
    getMessageFallback({ namespace, key }) {
      return formatMissingTranslationKey(namespace, key);
    },
  };
});
