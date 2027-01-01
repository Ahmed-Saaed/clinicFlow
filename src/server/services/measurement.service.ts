import type {
  AppointmentStatus,
  MessageDirection,
  MessageEventType,
  Prisma,
  ReminderStatus,
} from "@prisma/client";
import { z } from "zod";
import { hasPermission } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getTenantDb } from "@/server/db/tenant";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/lib/errors";
import {
  addDaysToCairoDateString,
  CLINIC_TIMEZONE,
  formatInCairo,
  getCairoDayBounds,
  getTodayCairoDateString,
  nowUtc,
} from "@/server/lib/time";
import type { PagePaginationDto } from "@/server/services/desk.service";

export const MAX_MEASUREMENT_RANGE_DAYS = 366;
export const MAX_CSV_EXPORT_ROWS = 10_000;

export const MESSAGE_LOG_CSV_HEADERS = [
  "occurred_at_cairo",
  "occurred_at_utc",
  "direction",
  "event_type",
  "patient_name",
  "phone_e164",
  "appointment_starts_at_cairo",
  "template_name",
  "template_version",
  "reminder_status",
  "failure_code",
  "reply_text",
  "needs_attention",
  "provider_message_id",
  "provider_event_id",
] as const;

const STRICT_ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const strictCairoDateSchema = z
  .string()
  .regex(STRICT_ISO_DATE_RE, "Date must be in strict YYYY-MM-DD format.")
  .refine((value) => isValidCalendarDate(value), {
    message: "Date must be a valid calendar date.",
  });

/**
 * Validates that a `YYYY-MM-DD` string corresponds to a real Gregorian calendar
 * date (rejecting values like `2026-02-30` or `2026-13-01`).
 */
export function isValidCalendarDate(dateString: string): boolean {
  if (!STRICT_ISO_DATE_RE.test(dateString)) {
    return false;
  }
  const [yearRaw, monthRaw, dayRaw] = dateString.split("-");
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Query parameters accepted by `GET /api/measurement/summary`.
 */
export const measurementSummaryQuerySchema = z.object({
  from: z.preprocess(emptyToUndefined, strictCairoDateSchema.optional()),
  to: z.preprocess(emptyToUndefined, strictCairoDateSchema.optional()),
  doctorId: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
});

export type MeasurementSummaryQuery = z.infer<typeof measurementSummaryQuerySchema>;

const messageDirectionEnum = z.enum(["OUTBOUND", "INBOUND"]);
const messageEventTypeEnum = z.enum([
  "SENT",
  "DELIVERED",
  "READ",
  "FAILED",
  "BUTTON_CONFIRM",
  "BUTTON_CANCEL",
  "TEXT_REPLY",
  "STOP_KEYWORD",
]);

/**
 * Query parameters accepted by `GET /api/measurement/message-log`.
 */
export const measurementMessageLogQuerySchema = z.object({
  from: z.preprocess(emptyToUndefined, strictCairoDateSchema.optional()),
  to: z.preprocess(emptyToUndefined, strictCairoDateSchema.optional()),
  doctorId: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
  direction: z.preprocess(emptyToUndefined, messageDirectionEnum.optional()),
  eventType: z.preprocess(emptyToUndefined, messageEventTypeEnum.optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type MeasurementMessageLogQuery = z.infer<
  typeof measurementMessageLogQuerySchema
>;

/**
 * Query parameters accepted by `GET /api/measurement/message-log/export`.
 */
export const measurementExportQuerySchema = z.object({
  from: z.preprocess(emptyToUndefined, strictCairoDateSchema.optional()),
  to: z.preprocess(emptyToUndefined, strictCairoDateSchema.optional()),
  doctorId: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
  direction: z.preprocess(emptyToUndefined, messageDirectionEnum.optional()),
  eventType: z.preprocess(emptyToUndefined, messageEventTypeEnum.optional()),
});

export type MeasurementExportQuery = z.infer<typeof measurementExportQuerySchema>;

export interface ResolvedCairoDateRange {
  from: string;
  to: string;
  days: number;
  startUtc: Date;
  endUtcExclusive: Date;
}

export interface MeasurementDailyBreakdownRowDto {
  dateCairo: string;
  sent: number;
  confirmed: number;
  cancelled: number;
  noReply: number;
  failed: number;
  noShows: number;
}

export interface MeasurementSummaryDto {
  range: {
    from: string;
    to: string;
    days: number;
  };
  cohort: {
    sent: number;
    confirmed: number;
    cancelled: number;
    noReply: number;
    confirmedRatePercent: number | null;
    cancelledRatePercent: number | null;
    noReplyRatePercent: number | null;
  };
  delivery: {
    deliveredOrRead: number;
    read: number;
    failed: number;
    skipped: number;
  };
  appointments: {
    totalAppointments: number;
    seen: number;
    noShow: number;
    cancelledAppointments: number;
    noShowRatePercent: number | null;
  };
  dailyBreakdown: MeasurementDailyBreakdownRowDto[];
}

export interface MeasurementMessageLogItemDto {
  id: string;
  occurredAt: string;
  direction: MessageDirection;
  eventType: MessageEventType;
  replyText: string | null;
  needsAttention: boolean;
  providerMessageId: string | null;
  providerEventId: string | null;
  patient: {
    id: string;
    fullName: string;
    phoneE164: string | null;
  } | null;
  appointment: {
    id: string;
    startsAt: string;
    status: AppointmentStatus;
    doctorDisplayName: string | null;
  } | null;
  reminder: {
    id: string;
    templateName: string;
    templateVersion: string;
    status: ReminderStatus;
    failureCode: string | null;
  } | null;
}

export interface MeasurementMessageLogDto {
  range: {
    from: string;
    to: string;
    days: number;
  };
  items: MeasurementMessageLogItemDto[];
  pagination: PagePaginationDto;
}

export interface MeasurementCsvExportResult {
  filename: string;
  csv: string;
  rowCount: number;
}

/**
 * Checks whether an authenticated staff member is allowed to bulk export
 * the clinic message log CSV (Spec 0006 AC-7).
 */
export function canExportMessageLog(ctx: AuthContext): boolean {
  if (!hasPermission(ctx, "appointments.reminders.read")) {
    return false;
  }
  return (
    ctx.role === "OWNER" || ctx.role === "OPERATOR" || hasPermission(ctx, "audit.read")
  );
}

/**
 * Rounds a percentage value to 1 decimal place.
 */
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function safeRatePercent(numerator: number, denominator: number): number | null {
  if (denominator <= 0) {
    return null;
  }
  return round1((numerator / denominator) * 100);
}

/**
 * Resolves and validates a Cairo calendar date range (`from`..`to`), defaulting
 * to the last 7 Cairo calendar days ending today and rejecting inverted ranges
 * or spans exceeding 366 inclusive days with `ValidationError` (422).
 */
export function resolveMeasurementDateRange(
  input: { from?: string; to?: string },
  timeZone: string = CLINIC_TIMEZONE,
  now: Date = nowUtc()
): ResolvedCairoDateRange {
  const defaultTo = getTodayCairoDateString(now, timeZone);
  const defaultFrom = addDaysToCairoDateString(defaultTo, -6);

  const from = input.from ?? defaultFrom;
  const to = input.to ?? defaultTo;

  if (!isValidCalendarDate(from) || !isValidCalendarDate(to)) {
    throw new ValidationError("Date range must use valid YYYY-MM-DD dates.");
  }

  if (from > to) {
    throw new ValidationError("Start date (from) must be on or before end date (to).");
  }

  const fromParts = from.split("-").map(Number);
  const toParts = to.split("-").map(Number);
  const fromUtcDay = Date.UTC(
    fromParts[0] ?? 0,
    (fromParts[1] ?? 1) - 1,
    fromParts[2] ?? 1
  );
  const toUtcDay = Date.UTC(toParts[0] ?? 0, (toParts[1] ?? 1) - 1, toParts[2] ?? 1);
  const days = Math.round((toUtcDay - fromUtcDay) / 86_400_000) + 1;

  if (days > MAX_MEASUREMENT_RANGE_DAYS) {
    throw new ValidationError(
      `Date range cannot exceed ${MAX_MEASUREMENT_RANGE_DAYS} days.`
    );
  }

  const { startUtc } = getCairoDayBounds(from, timeZone);
  const { endUtcExclusive } = getCairoDayBounds(to, timeZone);

  return {
    from,
    to,
    days,
    startUtc,
    endUtcExclusive,
  };
}

/**
 * Verifies that an optional `doctorId` belongs to the active clinic, throwing
 * 404 when unknown or owned by another clinic.
 */
async function assertDoctorExistsInClinic(
  ctx: AuthContext,
  doctorId: string | undefined
): Promise<void> {
  if (!doctorId) return;
  const db = getTenantDb(ctx);
  const doctor = await db.doctor.findFirst({
    where: { id: doctorId },
    select: { id: true },
  });
  if (!doctor) {
    throw new NotFoundError("Doctor was not found in this clinic.");
  }
}

/**
 * Escapes a single CSV cell per RFC 4180 while neutralizing Excel/Sheets
 * formula injection: any value starting (even after leading whitespace) with
 * `=`, `+`, `-`, `@`, `\t`, `\r`, or `\n` is prefixed with a single quote `'`.
 */
export function escapeCsvCell(value: string | boolean | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  let text = typeof value === "boolean" ? (value ? "true" : "false") : value;

  if (/^[\s\t\r\n]*[=+\-@\t\r\n]/.test(text)) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

/**
 * Formats an array of CSV rows with UTF-8 BOM (`\uFEFF`) and CRLF (`\r\n`)
 * line endings so Arabic text opens cleanly in Microsoft Excel.
 */
export function buildExcelSafeCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | boolean | null | undefined>>
): string {
  const lines: string[] = [
    headers.map((header) => escapeCsvCell(header)).join(","),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * Computes the read-time Reminder Measurement scorecard, delivery counts,
 * appointment outcomes, and zero-filled daily breakdown over a Cairo date range.
 *
 * Reconciliation invariant: `cohort.sent === cohort.confirmed + cohort.cancelled + cohort.noReply`
 * always holds because every sent reminder is partitioned into exactly one
 * bucket using its latest linked inbound button reply.
 */
export async function getMeasurementSummary(
  ctx: AuthContext,
  query: MeasurementSummaryQuery
): Promise<MeasurementSummaryDto> {
  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const range = resolveMeasurementDateRange(query, timeZone);
  await assertDoctorExistsInClinic(ctx, query.doctorId);

  const db = getTenantDb(ctx);
  const doctorRelationFilter = query.doctorId
    ? { appointment: { doctorId: query.doctorId } }
    : {};

  const [sentReminders, failedOrSkippedReminders, appointments] = await Promise.all([
    db.reminder.findMany({
      where: {
        status: { in: ["SENT", "DELIVERED", "READ"] },
        sentAt: {
          gte: range.startUtc,
          lt: range.endUtcExclusive,
        },
        ...doctorRelationFilter,
      },
      select: {
        id: true,
        status: true,
        sentAt: true,
        messageEvents: {
          where: {
            direction: "INBOUND",
            eventType: { in: ["BUTTON_CONFIRM", "BUTTON_CANCEL"] },
          },
          orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: {
            eventType: true,
          },
        },
      },
    }),
    db.reminder.findMany({
      where: {
        status: { in: ["FAILED", "SKIPPED"] },
        scheduledFor: {
          gte: range.startUtc,
          lt: range.endUtcExclusive,
        },
        ...doctorRelationFilter,
      },
      select: {
        status: true,
        scheduledFor: true,
      },
    }),
    db.appointment.findMany({
      where: {
        startsAt: {
          gte: range.startUtc,
          lt: range.endUtcExclusive,
        },
        ...(query.doctorId ? { doctorId: query.doctorId } : {}),
      },
      select: {
        status: true,
        startsAt: true,
      },
    }),
  ]);

  // Initialize zero-filled daily breakdown map in ascending Cairo date order.
  const dailyMap = new Map<string, MeasurementDailyBreakdownRowDto>();
  for (let offset = 0; offset < range.days; offset += 1) {
    const dateCairo = addDaysToCairoDateString(range.from, offset);
    dailyMap.set(dateCairo, {
      dateCairo,
      sent: 0,
      confirmed: 0,
      cancelled: 0,
      noReply: 0,
      failed: 0,
      noShows: 0,
    });
  }

  let confirmed = 0;
  let cancelled = 0;
  let noReply = 0;
  let deliveredOrRead = 0;
  let read = 0;

  for (const rem of sentReminders) {
    if (rem.status === "DELIVERED" || rem.status === "READ") {
      deliveredOrRead += 1;
    }
    if (rem.status === "READ") {
      read += 1;
    }

    const latestButton = rem.messageEvents[0]?.eventType;
    const dayKey = rem.sentAt ? formatInCairo(rem.sentAt, "yyyy-MM-dd") : null;
    const dayBucket = dayKey ? dailyMap.get(dayKey) : undefined;

    if (dayBucket) {
      dayBucket.sent += 1;
    }

    if (latestButton === "BUTTON_CONFIRM") {
      confirmed += 1;
      if (dayBucket) dayBucket.confirmed += 1;
    } else if (latestButton === "BUTTON_CANCEL") {
      cancelled += 1;
      if (dayBucket) dayBucket.cancelled += 1;
    } else {
      noReply += 1;
      if (dayBucket) dayBucket.noReply += 1;
    }
  }

  let failed = 0;
  let skipped = 0;
  for (const rem of failedOrSkippedReminders) {
    if (rem.status === "FAILED") {
      failed += 1;
      const dayKey = formatInCairo(rem.scheduledFor, "yyyy-MM-dd");
      const dayBucket = dailyMap.get(dayKey);
      if (dayBucket) dayBucket.failed += 1;
    } else if (rem.status === "SKIPPED") {
      skipped += 1;
    }
  }

  let seen = 0;
  let noShow = 0;
  let cancelledAppointments = 0;
  for (const appt of appointments) {
    if (appt.status === "SEEN") {
      seen += 1;
    } else if (appt.status === "NO_SHOW") {
      noShow += 1;
      const dayKey = formatInCairo(appt.startsAt, "yyyy-MM-dd");
      const dayBucket = dailyMap.get(dayKey);
      if (dayBucket) dayBucket.noShows += 1;
    } else if (appt.status === "CANCELLED") {
      cancelledAppointments += 1;
    }
  }

  const sent = sentReminders.length;

  return {
    range: {
      from: range.from,
      to: range.to,
      days: range.days,
    },
    cohort: {
      sent,
      confirmed,
      cancelled,
      noReply,
      confirmedRatePercent: safeRatePercent(confirmed, sent),
      cancelledRatePercent: safeRatePercent(cancelled, sent),
      noReplyRatePercent: safeRatePercent(noReply, sent),
    },
    delivery: {
      deliveredOrRead,
      read,
      failed,
      skipped,
    },
    appointments: {
      totalAppointments: appointments.length,
      seen,
      noShow,
      cancelledAppointments,
      noShowRatePercent: safeRatePercent(noShow, seen + noShow),
    },
    dailyBreakdown: Array.from(dailyMap.values()),
  };
}

function buildMessageLogWhere(
  range: ResolvedCairoDateRange,
  filters: {
    doctorId?: string;
    direction?: MessageDirection;
    eventType?: MessageEventType;
  }
): Prisma.MessageEventWhereInput {
  return {
    occurredAt: {
      gte: range.startUtc,
      lt: range.endUtcExclusive,
    },
    ...(filters.doctorId ? { appointment: { doctorId: filters.doctorId } } : {}),
    ...(filters.direction ? { direction: filters.direction } : {}),
    ...(filters.eventType ? { eventType: filters.eventType } : {}),
  };
}

/**
 * Lists paginated clinic-scoped `MessageEvent` rows over a Cairo date range
 * with joined patient, appointment, and reminder summaries.
 */
export async function listMeasurementMessageLog(
  ctx: AuthContext,
  query: MeasurementMessageLogQuery
): Promise<MeasurementMessageLogDto> {
  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const range = resolveMeasurementDateRange(query, timeZone);
  await assertDoctorExistsInClinic(ctx, query.doctorId);

  const db = getTenantDb(ctx);
  const where = buildMessageLogWhere(range, query);

  const [total, rows] = await Promise.all([
    db.messageEvent.count({ where }),
    db.messageEvent.findMany({
      where,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        occurredAt: true,
        direction: true,
        eventType: true,
        replyText: true,
        needsAttention: true,
        providerMessageId: true,
        providerEventId: true,
        patient: {
          select: {
            id: true,
            fullName: true,
            phoneE164: true,
          },
        },
        appointment: {
          select: {
            id: true,
            startsAt: true,
            status: true,
            doctor: {
              select: {
                displayName: true,
              },
            },
          },
        },
        reminder: {
          select: {
            id: true,
            templateName: true,
            templateVersion: true,
            status: true,
            failureCode: true,
          },
        },
      },
    }),
  ]);

  return {
    range: {
      from: range.from,
      to: range.to,
      days: range.days,
    },
    items: rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurredAt.toISOString(),
      direction: row.direction,
      eventType: row.eventType,
      replyText: row.replyText,
      needsAttention: row.needsAttention,
      providerMessageId: row.providerMessageId,
      providerEventId: row.providerEventId,
      patient: row.patient
        ? {
            id: row.patient.id,
            fullName: row.patient.fullName,
            phoneE164: row.patient.phoneE164,
          }
        : null,
      appointment: row.appointment
        ? {
            id: row.appointment.id,
            startsAt: row.appointment.startsAt.toISOString(),
            status: row.appointment.status,
            doctorDisplayName: row.appointment.doctor?.displayName ?? null,
          }
        : null,
      reminder: row.reminder
        ? {
            id: row.reminder.id,
            templateName: row.reminder.templateName,
            templateVersion: row.reminder.templateVersion,
            status: row.reminder.status,
            failureCode: row.reminder.failureCode,
          }
        : null,
    })),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    },
  };
}

/**
 * Exports up to 10,000 filtered `MessageEvent` rows as an Excel-safe UTF-8 BOM
 * CRLF CSV file for authorized owners/operators/auditors, and writes a single
 * zero-PII `AuditLog` entry (`message_log.exported`).
 */
export async function exportMeasurementMessageLogCsv(
  ctx: AuthContext,
  query: MeasurementExportQuery
): Promise<MeasurementCsvExportResult> {
  if (!canExportMessageLog(ctx)) {
    throw new ForbiddenError(
      "You do not have permission to export the clinic message log."
    );
  }

  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const range = resolveMeasurementDateRange(query, timeZone);
  await assertDoctorExistsInClinic(ctx, query.doctorId);

  const db = getTenantDb(ctx);
  const where = buildMessageLogWhere(range, query);

  // Check total row count first so oversized exports fail cleanly with 422 JSON.
  const totalCount = await db.messageEvent.count({ where });
  if (totalCount > MAX_CSV_EXPORT_ROWS) {
    throw new ValidationError(
      `Export exceeds the maximum limit of ${MAX_CSV_EXPORT_ROWS} rows (${totalCount} matching rows). Please narrow your date range or filters.`
    );
  }

  const rows = await db.messageEvent.findMany({
    where,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    select: {
      occurredAt: true,
      direction: true,
      eventType: true,
      replyText: true,
      needsAttention: true,
      providerMessageId: true,
      providerEventId: true,
      patient: {
        select: {
          fullName: true,
          phoneE164: true,
        },
      },
      appointment: {
        select: {
          startsAt: true,
        },
      },
      reminder: {
        select: {
          templateName: true,
          templateVersion: true,
          status: true,
          failureCode: true,
        },
      },
    },
  });

  const csvRows = rows.map((row) => [
    formatInCairo(row.occurredAt, "yyyy-MM-dd HH:mm:ss"),
    row.occurredAt.toISOString(),
    row.direction,
    row.eventType,
    row.patient?.fullName ?? "",
    row.patient?.phoneE164 ?? "",
    row.appointment
      ? formatInCairo(row.appointment.startsAt, "yyyy-MM-dd HH:mm:ss")
      : "",
    row.reminder?.templateName ?? "",
    row.reminder?.templateVersion ?? "",
    row.reminder?.status ?? "",
    row.reminder?.failureCode ?? "",
    row.replyText ?? "",
    row.needsAttention,
    row.providerMessageId ?? "",
    row.providerEventId ?? "",
  ]);

  const csv = buildExcelSafeCsv(MESSAGE_LOG_CSV_HEADERS, csvRows);

  // Record mandatory zero-PII audit log for bulk message log export.
  await db.auditLog.create({
    data: {
      clinicId: ctx.clinicId,
      actorUserId: ctx.userId,
      actorSource: "MANUAL",
      action: "message_log.exported",
      entityType: "MessageEvent",
      entityId: ctx.clinicId,
      metadata: {
        from: range.from,
        to: range.to,
        doctorId: query.doctorId ?? null,
        direction: query.direction ?? null,
        eventType: query.eventType ?? null,
        rowCount: rows.length,
      },
    },
  });

  return {
    filename: `clinicflow-message-log-${range.from}-to-${range.to}.csv`,
    csv,
    rowCount: rows.length,
  };
}
