"use client";

import { useLocale } from "next-intl";
import type { AppLocale } from "@/i18n/routing";
import { formatCairoTimeParts, type CairoTimeMode } from "@/lib/format/time";
import { cn } from "@/lib/utils";

export interface CairoTimeProps {
  /** UTC Date object or ISO 8601 timestamp string. */
  value: Date | string | null | undefined;
  /** Display format: 12-hour time only, calendar date only, or both (default). */
  mode?: CairoTimeMode;
  /** Optional explicit locale override; defaults to the active next-intl locale. */
  locale?: AppLocale;
  className?: string;
}

/**
 * Renders a UTC timestamp formatted in `Africa/Cairo` inside a semantic `<time>` tag.
 *
 * In Arabic RTL, wraps only the numeric clock (`6:30`) in `<span dir="ltr">`
 * inside `<bdi>` so the Arabic `ص`/`م` suffix stays in natural RTL reading order
 * after the digits under Unicode UAX #9. Gracefully renders `"—"` on invalid input.
 */
export function CairoTime({
  value,
  mode = "dateTime",
  locale: localeOverride,
  className,
}: CairoTimeProps) {
  const activeLocale = useLocale() as AppLocale;
  const locale = localeOverride ?? activeLocale;

  if (value === null || value === undefined || value === "") {
    return (
      <time className={cn("tabular-nums", className)} aria-label="—">
        —
      </time>
    );
  }

  let parts;
  try {
    parts = formatCairoTimeParts(value, locale, mode);
  } catch {
    return (
      <time className={cn("tabular-nums", className)} aria-label="—">
        —
      </time>
    );
  }

  if (locale === "ar") {
    return (
      <time dateTime={parts.isoUtc} className={cn("tabular-nums", className)}>
        {mode === "time" ? (
          <bdi>
            <span dir="ltr">{parts.clockText}</span> {parts.period}
          </bdi>
        ) : mode === "date" ? (
          <bdi>{parts.dateText}</bdi>
        ) : (
          <bdi>
            {parts.dateText}، <span dir="ltr">{parts.clockText}</span> {parts.period}
          </bdi>
        )}
      </time>
    );
  }

  return (
    <time dateTime={parts.isoUtc} className={cn("tabular-nums", className)}>
      <bdi dir="ltr">{parts.formatted}</bdi>
    </time>
  );
}
