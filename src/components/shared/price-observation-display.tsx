"use client";

import type { PriceSourceType } from "@prisma/client";
import { useLocale, useTranslations } from "next-intl";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { EgpAmount } from "@/components/shared/egp-amount";
import { Badge } from "@/components/ui/badge";
import type { AppLocale } from "@/i18n/routing";
import { cn } from "@/lib/utils";

export interface PriceObservationDisplayProps {
  /** Integer minor units (e.g. 45000 = 450 EGP). */
  unitPriceMinor: number;
  /** 3-letter ISO currency code (e.g. "EGP"). */
  currencyCode: string;
  /** Quantity priced (e.g. 1). */
  quantityPriced?: number;
  /** Unit priced label (e.g. "box of 100"). */
  unitPriced?: string;
  /** Mandatory observed calendar date (`YYYY-MM-DD`). */
  observedAt: string;
  /** Optional pre-computed age in Cairo calendar days. */
  observedAgeDays?: number;
  /** Mandatory source type (`INVOICE`, `QUOTE`, `RECEIPT`, `OTHER`). */
  sourceType: PriceSourceType;
  /** Mandatory source reference (e.g. invoice number). */
  sourceReference: string;
  /** Compact inline layout for notification items vs standard card layout. */
  compact?: boolean;
  className?: string;
}

/**
 * Formats a `YYYY-MM-DD` clinic date string in the active locale with Western
 * digits so observed dates never shift across timezones.
 */
function formatDateOnlyDisplay(isoDate: string, locale: AppLocale): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!year || !month || !day) return isoDate;

  const utcDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const intlLocale = locale === "ar" ? "ar-EG-u-nu-latn" : "en-US";
  return new Intl.DateTimeFormat(intlLocale, {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(utcDate);
}

/**
 * Mandatory price display primitive for ClinicFlow.
 *
 * Per PRD FR-37 and Release 3 Definition of Done, no screen may render a
 * supplier price without its observed date and source type. Using this
 * component guarantees every displayed price carries its EGP amount,
 * observed date (with age when provided), source type badge, and source
 * reference with UAX #9 safe bidi isolation.
 */
export function PriceObservationDisplay({
  unitPriceMinor,
  currencyCode,
  quantityPriced,
  unitPriced,
  observedAt,
  observedAgeDays,
  sourceType,
  sourceReference,
  compact = false,
  className,
}: PriceObservationDisplayProps) {
  const locale = useLocale() as AppLocale;
  const t = useTranslations("materials.prices");

  const formattedDate = formatDateOnlyDisplay(observedAt, locale);
  const ageLabel =
    observedAgeDays === undefined
      ? null
      : observedAgeDays === 0
        ? t("age.today")
        : observedAgeDays === 1
          ? t("age.yesterday")
          : t("age.daysAgo", { count: observedAgeDays });

  return (
    <div className={cn("flex flex-col", compact ? "gap-1" : "gap-1.5", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <EgpAmount
          amountMinor={unitPriceMinor}
          currency={currencyCode}
          className={cn(
            "font-semibold text-foreground",
            compact ? "text-xs" : "text-base"
          )}
        />
        {unitPriced ? (
          <span className="text-xs text-muted-foreground">
            {quantityPriced !== undefined && quantityPriced !== 1
              ? t("perQuantityUnit", {
                  quantity: quantityPriced,
                  unit: unitPriced,
                })
              : t("perUnit", { unit: unitPriced })}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant="outline" className="text-[11px] font-medium">
          {t(`sourceTypes.${sourceType}`)}
        </Badge>
        <BidiIsolate className="font-mono text-[11px] text-foreground">
          {sourceReference}
        </BidiIsolate>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{formattedDate}</span>
        {ageLabel ? <span className="text-muted-foreground">({ageLabel})</span> : null}
      </div>
    </div>
  );
}
