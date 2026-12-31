"use client";

import { useLocale } from "next-intl";
import type { AppLocale } from "@/i18n/routing";
import { formatEgpParts } from "@/lib/format/money";
import { cn } from "@/lib/utils";

export interface EgpAmountProps {
  /** Integer minor units (e.g. 125000 for 1,250 EGP, -12050 for -120.50 EGP). */
  amountMinor: number;
  /** ISO currency code; defaults to `"EGP"`. */
  currency?: string;
  /** Optional explicit locale override; defaults to the active next-intl locale. */
  locale?: AppLocale;
  className?: string;
}

/**
 * Renders an integer minor-unit currency amount with tabular numerals and
 * UAX #9 safe bidirectional isolation.
 *
 * In Arabic RTL for EGP, isolates only the signed numeric value inside
 * `<span dir="ltr">` (`<bdi><span dir="ltr">-120.50</span> ج.م</bdi>`) so
 * the `ج.م` suffix stays in natural RTL reading order after the digits.
 */
export function EgpAmount({
  amountMinor,
  currency = "EGP",
  locale: localeOverride,
  className,
}: EgpAmountProps) {
  const activeLocale = useLocale() as AppLocale;
  const locale = localeOverride ?? activeLocale;

  const parts = formatEgpParts(amountMinor, locale, currency);

  if (locale === "ar" && parts.isEgp) {
    return (
      <bdi className={cn("tabular-nums", className)}>
        <span dir="ltr">{parts.signedNumeric}</span> {parts.currencyLabel}
      </bdi>
    );
  }

  return (
    <bdi dir="ltr" className={cn("tabular-nums", className)}>
      {parts.formatted}
    </bdi>
  );
}
