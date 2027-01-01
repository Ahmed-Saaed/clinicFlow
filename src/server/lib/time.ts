import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { CLINIC_TIMEZONE } from "@/lib/format/time";
import { ValidationError } from "@/server/lib/errors";

/**
 * Re-exported from the browser-safe format module so server code and UI code
 * share one canonical clinic timezone constant (`Africa/Cairo`).
 */
export { CLINIC_TIMEZONE };

/**
 * Returns the current UTC timestamp as a JavaScript Date.
 */
export function nowUtc(): Date {
  return new Date();
}

/**
 * Formats a Date as an ISO 8601 UTC string (for example, "2026-12-31T02:47:00.000Z").
 */
export function toIsoUtc(date: Date = nowUtc()): string {
  return date.toISOString();
}

/**
 * Converts a UTC Date or ISO timestamp into the clinic timezone (Africa/Cairo)
 * and formats it using a date-fns format string (default: 12-hour date and time).
 */
export function formatInCairo(
  input: Date | string,
  pattern = "yyyy-MM-dd hh:mm a"
): string {
  const date = typeof input === "string" ? new Date(input) : input;
  const cairoDate = new TZDate(date, CLINIC_TIMEZONE);
  return format(cairoDate, pattern);
}

/**
 * Converts a UTC Date into the clinic's local calendar date represented as
 * UTC midnight (`Date.UTC(year, month, day)`), safe for PostgreSQL `DATE`
 * columns (`@db.Date`) such as `Reminder.sendDate` and `ApprovalChaseTask.chaseDate`.
 *
 * Example: `2026-12-31T22:30:00Z` in `Africa/Cairo` (UTC+2) is `2027-01-01 00:30`
 * locally, so this returns `2027-01-01T00:00:00.000Z`.
 */
export function toClinicLocalDate(
  utcDate: Date,
  timeZone: string = CLINIC_TIMEZONE
): Date {
  if (!(utcDate instanceof Date) || Number.isNaN(utcDate.getTime())) {
    throw new ValidationError("A valid UTC Date is required for toClinicLocalDate.");
  }

  let localDate: TZDate;
  try {
    localDate = new TZDate(utcDate, timeZone);
  } catch {
    throw new ValidationError("Invalid clinic timezone.");
  }

  if (Number.isNaN(localDate.getTime())) {
    throw new ValidationError("Invalid clinic timezone.");
  }

  return new Date(
    Date.UTC(localDate.getFullYear(), localDate.getMonth(), localDate.getDate())
  );
}

/**
 * Converts Arabic-Indic digits (٠-٩) and Extended Arabic-Indic digits (۰-۹)
 * into ASCII digits (0-9) so dates and times pasted from Arabic spreadsheets parse cleanly.
 */
function toAsciiDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (char) => String(char.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (char) => String(char.charCodeAt(0) - 0x06f0));
}

/**
 * Validates that a calendar year, month (1-12), and day (1-31) represent a real
 * Gregorian calendar date (for example, rejects 2027-02-30).
 */
function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Parses a clinic-local calendar date string into `{ year, month, day }`.
 * Accepts `YYYY-MM-DD`, `YYYY/MM/DD`, `DD/MM/YYYY`, and `DD-MM-YYYY` (with optional Arabic-Indic digits).
 */
export function parseCairoDateParts(rawDate: string): {
  year: number;
  month: number;
  day: number;
} {
  const cleaned = toAsciiDigits(rawDate).trim();

  // ISO-style: YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(cleaned);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return { year, month, day };
    }
    throw new ValidationError("Invalid calendar date.");
  }

  // Day-first format common in Egyptian Excel sheets: DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(cleaned);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return { year, month, day };
    }
    throw new ValidationError("Invalid calendar date.");
  }

  throw new ValidationError("Date must be in YYYY-MM-DD or DD/MM/YYYY format.");
}

/**
 * Parses a clinic-local time string into 24-hour `{ hours, minutes }`.
 * Accepts 24-hour (`14:30`, `9:00`), 12-hour English (`2:30 PM`, `9:00 am`),
 * and 12-hour Arabic (`2:30 م`, `9:00 ص`) with optional seconds and Arabic-Indic digits.
 */
export function parseCairoTimeParts(rawTime: string): {
  hours: number;
  minutes: number;
} {
  const cleaned = toAsciiDigits(rawTime).trim();

  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm|ص|م)?$/i.exec(cleaned);
  if (!match) {
    throw new ValidationError("Time must be in HH:MM (24-hour) or HH:MM AM/PM format.");
  }

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] ? Number(match[3]) : 0;
  const meridiem = match[4]?.toLowerCase();

  if (minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
    throw new ValidationError("Invalid time value.");
  }

  if (meridiem) {
    if (hours < 1 || hours > 12) {
      throw new ValidationError("12-hour time must have an hour between 1 and 12.");
    }
    const isPm = meridiem === "pm" || meridiem === "م";
    if (isPm && hours !== 12) {
      hours += 12;
    } else if (!isPm && hours === 12) {
      hours = 0;
    }
  } else if (hours < 0 || hours > 23) {
    throw new ValidationError("24-hour time must have an hour between 0 and 23.");
  }

  return { hours, minutes };
}

/**
 * Converts a clinic-local calendar date and time (in `Africa/Cairo` by default)
 * into a UTC `Date` suitable for storing in PostgreSQL `TIMESTAMPTZ(3)`.
 */
export function parseCairoDateTime(
  rawDate: string,
  rawTime: string,
  timeZone: string = CLINIC_TIMEZONE
): Date {
  const { year, month, day } = parseCairoDateParts(rawDate);
  const { hours, minutes } = parseCairoTimeParts(rawTime);

  const tzDate = new TZDate(year, month - 1, day, hours, minutes, 0, 0, timeZone);
  if (Number.isNaN(tzDate.getTime())) {
    throw new ValidationError("Could not resolve date and time in clinic timezone.");
  }

  return new Date(tzDate.getTime());
}

/**
 * Parses a combined date-time string into a UTC `Date`.
 * - If the string includes an explicit timezone offset (`Z`, `+02:00`, `-05:00`), parses as ISO 8601.
 * - Otherwise splits into local date + time and interprets in `Africa/Cairo`.
 */
export function parseFlexibleCairoDateTime(
  rawDateTime: string,
  timeZone: string = CLINIC_TIMEZONE
): Date {
  const cleaned = toAsciiDigits(rawDateTime).trim();
  if (cleaned.length === 0) {
    throw new ValidationError("Appointment date and time are required.");
  }

  // Explicit ISO 8601 with timezone designator
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(cleaned)) {
    const parsed = new Date(cleaned);
    if (Number.isNaN(parsed.getTime())) {
      throw new ValidationError("Invalid ISO date-time value.");
    }
    return parsed;
  }

  // Combined local date and time separated by space or `T`
  const splitMatch = /^(\S+)[\sT]+(.+)$/.exec(cleaned);
  if (!splitMatch) {
    throw new ValidationError(
      "Date and time must include both date and time (for example, 2027-01-15 14:30)."
    );
  }

  return parseCairoDateTime(splitMatch[1]!, splitMatch[2]!, timeZone);
}

/**
 * Returns the UTC `[start, endExclusive)` bounds for a `YYYY-MM-DD` calendar day
 * in the clinic's timezone (`Africa/Cairo`), handling DST transitions accurately.
 */
export function getCairoDayBounds(
  dateString: string,
  timeZone: string = CLINIC_TIMEZONE
): { startUtc: Date; endUtcExclusive: Date } {
  const { year, month, day } = parseCairoDateParts(dateString);
  const startTz = new TZDate(year, month - 1, day, 0, 0, 0, 0, timeZone);
  const nextDayTz = new TZDate(year, month - 1, day + 1, 0, 0, 0, 0, timeZone);

  if (Number.isNaN(startTz.getTime()) || Number.isNaN(nextDayTz.getTime())) {
    throw new ValidationError("Invalid clinic date range.");
  }

  return {
    startUtc: new Date(startTz.getTime()),
    endUtcExclusive: new Date(nextDayTz.getTime()),
  };
}

/**
 * Returns today's calendar date string (`YYYY-MM-DD`) in `Africa/Cairo`.
 */
export function getTodayCairoDateString(
  now: Date = nowUtc(),
  timeZone: string = CLINIC_TIMEZONE
): string {
  const cairoNow = new TZDate(now, timeZone);
  const year = cairoNow.getFullYear();
  const month = String(cairoNow.getMonth() + 1).padStart(2, "0");
  const day = String(cairoNow.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Adds a whole number of calendar days to a `YYYY-MM-DD` Cairo date string.
 */
export function addDaysToCairoDateString(
  dateString: string,
  deltaDays: number
): string {
  const { year, month, day } = parseCairoDateParts(dateString);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
