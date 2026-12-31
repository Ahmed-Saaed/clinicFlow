import type { AppLocale } from "@/i18n/routing";

/**
 * Default clinic timezone for ClinicFlow.
 *
 * Shared between browser UI components and server helpers. All timestamps are
 * stored in UTC in PostgreSQL and converted to Africa/Cairo when rendered.
 */
export const CLINIC_TIMEZONE = "Africa/Cairo";

export type CairoTimeMode = "time" | "date" | "dateTime";

export interface CairoTimeParts {
  /** Normalized ISO 8601 UTC string for `<time dateTime={...}>`. */
  isoUtc: string;
  /** Formatted calendar date without time (e.g. "15 يوليو 2026" or "15 Jul 2026"). */
  dateText: string;
  /** 12-hour clock digits only, Western numerals (e.g. "6:30"). */
  clockText: string;
  /** Localized meridiem period ("ص"/"م" in Arabic, "am"/"pm" in English). */
  period: string;
  /** Full formatted string for the requested mode with ASCII spaces only. */
  formatted: string;
}

/**
 * Parses a Date or ISO string and throws a RangeError if invalid.
 */
function parseUtcDate(input: Date | string): Date {
  const date = typeof input === "string" ? new Date(input) : input;
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new RangeError("Invalid date passed to Cairo time formatter.");
  }
  return date;
}

/**
 * Normalizes any Unicode non-breaking or narrow spaces produced by ICU
 * into standard ASCII spaces so strings render and test predictably.
 */
function normalizeSpaces(value: string): string {
  return value.replace(/[\u00A0\u202F]/g, " ").trim();
}

/**
 * Converts a UTC Date or ISO timestamp into structured Africa/Cairo parts.
 *
 * Always uses Western digits (`0`-`9`) and deterministic `ص`/`م` (Arabic) or
 * `am`/`pm` (English) suffixes so `<CairoTime />` can isolate digits under
 * Unicode UAX #9 without flipping Arabic suffixes.
 */
export function formatCairoTimeParts(
  input: Date | string,
  locale: AppLocale,
  mode: CairoTimeMode = "dateTime"
): CairoTimeParts {
  const date = parseUtcDate(input);

  // Use 24-hour clock in Africa/Cairo to derive exact 12-hour digits and AM/PM
  // without relying on inconsistent ICU dayPeriod strings across platforms.
  const numericParts = new Intl.DateTimeFormat("en-US", {
    timeZone: CLINIC_TIMEZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const partMap = new Map(numericParts.map((part) => [part.type, part.value]));
  const year = partMap.get("year") ?? "";
  const day = String(Number(partMap.get("day") ?? "0"));
  const hour24 = Number(partMap.get("hour") ?? "0");
  const minute = partMap.get("minute") ?? "00";

  const isPm = hour24 >= 12;
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const clockText = `${hour12}:${minute}`;
  const period = locale === "ar" ? (isPm ? "م" : "ص") : isPm ? "pm" : "am";

  // Resolve localized month name in Africa/Cairo with Western numerals.
  const monthFormatter = new Intl.DateTimeFormat(
    locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB-u-nu-latn",
    {
      timeZone: CLINIC_TIMEZONE,
      month: locale === "ar" ? "long" : "short",
    }
  );
  const monthName = normalizeSpaces(monthFormatter.format(date));
  const dateText = normalizeSpaces(`${day} ${monthName} ${year}`);

  let formatted: string;
  if (mode === "time") {
    formatted = `${clockText} ${period}`;
  } else if (mode === "date") {
    formatted = dateText;
  } else {
    formatted =
      locale === "ar"
        ? `${dateText}، ${clockText} ${period}`
        : `${dateText}, ${clockText} ${period}`;
  }

  return {
    isoUtc: date.toISOString(),
    dateText,
    clockText,
    period,
    formatted,
  };
}

/**
 * Formats a UTC Date or ISO timestamp into an Africa/Cairo 12-hour display string.
 */
export function formatCairoTime(
  input: Date | string,
  locale: AppLocale,
  mode: CairoTimeMode = "dateTime"
): string {
  return formatCairoTimeParts(input, locale, mode).formatted;
}
