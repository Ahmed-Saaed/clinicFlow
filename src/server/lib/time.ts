import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { ValidationError } from "@/server/lib/errors";

/**
 * Default clinic timezone for ClinicFlow.
 *
 * All timestamps are stored in UTC in PostgreSQL and converted to
 * Africa/Cairo only when rendering for clinic staff or patients.
 */
export const CLINIC_TIMEZONE = "Africa/Cairo";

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
