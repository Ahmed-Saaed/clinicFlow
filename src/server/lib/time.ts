import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";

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
