"use client";

import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import type { ReactNode } from "react";
import type { AppLocale } from "@/i18n/routing";

interface IntlProviderProps {
  locale: AppLocale;
  messages: AbstractIntlMessages;
  timeZone: string;
  children: ReactNode;
}

/**
 * Client-side wrapper around NextIntlClientProvider.
 *
 * Preserves loud missing-key handling (`[MISSING: namespace.key]`) across the
 * React Server Component boundary because functions cannot be serialized from
 * Server Components into client props.
 */
export function IntlProvider({
  locale,
  messages,
  timeZone,
  children,
}: IntlProviderProps) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      timeZone={timeZone}
      onError={(error) => {
        if (process.env.NODE_ENV !== "production") {
          // Log only the error code and locale, never user input or PII.
          console.warn(`[i18n:${locale}] ${error.code}`);
        }
      }}
      getMessageFallback={({ namespace, key }) => {
        const fullKey = [namespace, key].filter(Boolean).join(".");
        return `[MISSING: ${fullKey}]`;
      }}
    >
      {children}
    </NextIntlClientProvider>
  );
}
