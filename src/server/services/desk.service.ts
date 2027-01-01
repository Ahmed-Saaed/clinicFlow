import type {
  AppointmentStatus,
  Locale,
  MessageDirection,
  MessageEventType,
  ReminderStatus,
} from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "@/server/auth/session";
import { getTenantDb } from "@/server/db/tenant";
import { ConflictError, NotFoundError } from "@/server/lib/errors";
import { normalizePhoneE164 } from "@/server/lib/phone";
import {
  addDaysToCairoDateString,
  CLINIC_TIMEZONE,
  getCairoDayBounds,
  getTodayCairoDateString,
  nowUtc,
} from "@/server/lib/time";
import { MANUAL_RESEND_COOLDOWN_MS } from "@/server/services/reminder.service";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

/**
 * Query parameters accepted by `GET /api/desk`.
 */
export const getDeskQuerySchema = z.object({
  day: z.enum(["today", "tomorrow"]).default("today"),
  doctorId: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
  status: z.preprocess(
    emptyToUndefined,
    z.enum(["BOOKED", "CONFIRMED", "CANCELLED", "NO_SHOW", "SEEN"]).optional()
  ),
  reminderStatus: z.preprocess(
    emptyToUndefined,
    z
      .enum([
        "NONE",
        "SCHEDULED",
        "SENT",
        "DELIVERED",
        "READ",
        "FAILED",
        "CANCELLED",
        "SKIPPED",
      ])
      .optional()
  ),
  q: z.preprocess(emptyToUndefined, z.string().trim().max(120).optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export type GetDeskQuery = z.infer<typeof getDeskQuerySchema>;

/**
 * Query parameters accepted by `GET /api/desk/needs-attention`.
 */
export const listNeedsAttentionQuerySchema = z.object({
  includeResolved: z
    .preprocess((value) => {
      if (value === true || value === "true") return true;
      if (value === false || value === "false" || value === undefined || value === "") {
        return false;
      }
      return value;
    }, z.boolean())
    .default(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
});

export type ListNeedsAttentionQuery = z.infer<typeof listNeedsAttentionQuerySchema>;

/**
 * Path parameter validation for `POST /api/desk/needs-attention/[eventId]/resolve`.
 */
export const resolveAttentionParamsSchema = z.object({
  eventId: z.string().uuid(),
});

export interface DeskLatestReminderDto {
  id: string;
  status: ReminderStatus;
  failureCode: string | null;
  skipReason: string | null;
  sentAt: string | null;
  isManualResend: boolean;
  attemptCount: number;
}

export interface DeskAppointmentItemDto {
  id: string;
  startsAt: string;
  endsAt: string | null;
  status: AppointmentStatus;
  branchName: string | null;
  operationalNotes: string | null;
  lastManualResendAt: string | null;
  resendAvailableAt: string | null;
  patient: {
    id: string;
    fullName: string;
    phoneE164: string | null;
    preferredLocale: Locale;
    messagingOptedOut: boolean;
  };
  doctor: {
    id: string;
    displayName: string;
    branchName: string | null;
  } | null;
  latestReminder: DeskLatestReminderDto | null;
}

export interface DeskSummaryDto {
  total: number;
  booked: number;
  confirmed: number;
  cancelled: number;
  noShow: number;
  seen: number;
  failedReminders: number;
}

export interface NeedsAttentionItemDto {
  id: string;
  direction: MessageDirection;
  eventType: MessageEventType;
  replyText: string | null;
  occurredAt: string;
  needsAttention: boolean;
  attentionResolvedAt: string | null;
  attentionResolvedByUserId: string | null;
  resolvedByDisplayName: string | null;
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
}

export interface PagePaginationDto {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface DeskViewDto {
  day: "today" | "tomorrow";
  dateCairo: string;
  serverNowUtc: string;
  summary: DeskSummaryDto;
  needsAttentionCount: number;
  needsAttentionPreview: NeedsAttentionItemDto[];
  items: DeskAppointmentItemDto[];
  pagination: PagePaginationDto;
}

export interface NeedsAttentionListDto {
  items: NeedsAttentionItemDto[];
  openCount: number;
  pagination: PagePaginationDto;
}

export interface ResolveAttentionResultDto {
  id: string;
  needsAttention: false;
  attentionResolvedAt: string;
  attentionResolvedByUserId: string | null;
}

/**
 * Shared Prisma select shape for needs attention rows so both the embedded
 * Desk preview and the dedicated needs attention endpoint stay consistent.
 */
const needsAttentionSelect = {
  id: true,
  direction: true,
  eventType: true,
  replyText: true,
  occurredAt: true,
  needsAttention: true,
  attentionResolvedAt: true,
  attentionResolvedByUserId: true,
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
  attentionResolvedByMembership: {
    select: {
      user: {
        select: {
          displayName: true,
        },
      },
    },
  },
} as const;

type RawNeedsAttentionRow = {
  id: string;
  direction: MessageDirection;
  eventType: MessageEventType;
  replyText: string | null;
  occurredAt: Date;
  needsAttention: boolean;
  attentionResolvedAt: Date | null;
  attentionResolvedByUserId: string | null;
  patient: {
    id: string;
    fullName: string;
    phoneE164: string | null;
  } | null;
  appointment: {
    id: string;
    startsAt: Date;
    status: AppointmentStatus;
    doctor: {
      displayName: string;
    } | null;
  } | null;
  attentionResolvedByMembership: {
    user: {
      displayName: string;
    };
  } | null;
};

function mapNeedsAttentionRow(row: RawNeedsAttentionRow): NeedsAttentionItemDto {
  return {
    id: row.id,
    direction: row.direction,
    eventType: row.eventType,
    replyText: row.replyText,
    occurredAt: row.occurredAt.toISOString(),
    needsAttention: row.needsAttention,
    attentionResolvedAt: row.attentionResolvedAt
      ? row.attentionResolvedAt.toISOString()
      : null,
    attentionResolvedByUserId: row.attentionResolvedByUserId,
    resolvedByDisplayName: row.attentionResolvedByMembership?.user.displayName ?? null,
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
  };
}

/**
 * Normalizes a free text search query into a normalized E.164 candidate when
 * possible so receptionists can type `010...` or `+2010...` and match stored
 * E.164 phone numbers.
 */
function tryNormalizeSearchPhone(rawQuery: string): string | null {
  try {
    return normalizePhoneE164(rawQuery);
  } catch {
    return null;
  }
}

/**
 * Loads the live Reception Desk payload for `today` or `tomorrow` in the
 * clinic's Cairo timezone, including KPI summary counters, filtered paginated
 * appointments with their latest reminder, and the first page of open needs
 * attention items so the Desk screen needs only one poll request.
 */
export async function getDeskView(
  ctx: AuthContext,
  query: GetDeskQuery
): Promise<DeskViewDto> {
  const db = getTenantDb(ctx);
  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const now = nowUtc();
  const todayCairo = getTodayCairoDateString(now, timeZone);
  const dateCairo =
    query.day === "tomorrow" ? addDaysToCairoDateString(todayCairo, 1) : todayCairo;
  const { startUtc, endUtcExclusive } = getCairoDayBounds(dateCairo, timeZone);

  const [dayAppointments, needsAttentionCount, needsAttentionRows] = await Promise.all([
    db.appointment.findMany({
      where: {
        startsAt: {
          gte: startUtc,
          lt: endUtcExclusive,
        },
        ...(query.doctorId ? { doctorId: query.doctorId } : {}),
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        branchName: true,
        operationalNotes: true,
        lastManualResendAt: true,
        patient: {
          select: {
            id: true,
            fullName: true,
            phoneE164: true,
            preferredLocale: true,
            messagingOptedOut: true,
          },
        },
        doctor: {
          select: {
            id: true,
            displayName: true,
            branchName: true,
          },
        },
        reminders: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: {
            id: true,
            status: true,
            failureCode: true,
            skipReason: true,
            sentAt: true,
            isManualResend: true,
            attemptCount: true,
          },
        },
      },
    }),
    db.messageEvent.count({
      where: {
        needsAttention: true,
        attentionResolvedAt: null,
      },
    }),
    db.messageEvent.findMany({
      where: {
        needsAttention: true,
        attentionResolvedAt: null,
      },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      take: 25,
      select: needsAttentionSelect,
    }),
  ]);

  // Compute day-wide KPI counters scoped to the selected Cairo day and doctor.
  const summary: DeskSummaryDto = {
    total: dayAppointments.length,
    booked: 0,
    confirmed: 0,
    cancelled: 0,
    noShow: 0,
    seen: 0,
    failedReminders: 0,
  };

  const mappedAll: DeskAppointmentItemDto[] = dayAppointments.map((row) => {
    switch (row.status) {
      case "BOOKED":
        summary.booked += 1;
        break;
      case "CONFIRMED":
        summary.confirmed += 1;
        break;
      case "CANCELLED":
        summary.cancelled += 1;
        break;
      case "NO_SHOW":
        summary.noShow += 1;
        break;
      case "SEEN":
        summary.seen += 1;
        break;
    }

    const latest = row.reminders[0] ?? null;
    if (latest?.status === "FAILED") {
      summary.failedReminders += 1;
    }

    // Only report an active cooldown timestamp when the 1-hour window has not expired.
    const cooldownEndMs = row.lastManualResendAt
      ? row.lastManualResendAt.getTime() + MANUAL_RESEND_COOLDOWN_MS
      : null;
    const resendAvailableAt =
      cooldownEndMs !== null && cooldownEndMs > now.getTime()
        ? new Date(cooldownEndMs).toISOString()
        : null;

    return {
      id: row.id,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt ? row.endsAt.toISOString() : null,
      status: row.status,
      branchName: row.branchName,
      operationalNotes: row.operationalNotes,
      lastManualResendAt: row.lastManualResendAt
        ? row.lastManualResendAt.toISOString()
        : null,
      resendAvailableAt,
      patient: {
        id: row.patient.id,
        fullName: row.patient.fullName,
        phoneE164: row.patient.phoneE164,
        preferredLocale: row.patient.preferredLocale,
        messagingOptedOut: row.patient.messagingOptedOut,
      },
      doctor: row.doctor
        ? {
            id: row.doctor.id,
            displayName: row.doctor.displayName,
            branchName: row.doctor.branchName,
          }
        : null,
      latestReminder: latest
        ? {
            id: latest.id,
            status: latest.status,
            failureCode: latest.failureCode,
            skipReason: latest.skipReason,
            sentAt: latest.sentAt ? latest.sentAt.toISOString() : null,
            isManualResend: latest.isManualResend,
            attemptCount: latest.attemptCount,
          }
        : null,
    };
  });

  // Apply optional status, latest-reminder status, and search filters.
  const searchLower = query.q?.toLowerCase() ?? null;
  const normalizedPhone = query.q ? tryNormalizeSearchPhone(query.q) : null;

  const filtered = mappedAll.filter((item) => {
    if (query.status && item.status !== query.status) {
      return false;
    }

    if (query.reminderStatus) {
      if (query.reminderStatus === "NONE") {
        if (item.latestReminder !== null) return false;
      } else if (item.latestReminder?.status !== query.reminderStatus) {
        return false;
      }
    }

    if (searchLower) {
      const nameMatches = item.patient.fullName.toLowerCase().includes(searchLower);
      const rawPhoneMatches = item.patient.phoneE164
        ? item.patient.phoneE164.toLowerCase().includes(searchLower)
        : false;
      const normalizedPhoneMatches =
        normalizedPhone && item.patient.phoneE164
          ? item.patient.phoneE164 === normalizedPhone ||
            item.patient.phoneE164.includes(normalizedPhone)
          : false;

      if (!nameMatches && !rawPhoneMatches && !normalizedPhoneMatches) {
        return false;
      }
    }

    return true;
  });

  const total = filtered.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.pageSize);
  const startIndex = (query.page - 1) * query.pageSize;
  const items = filtered.slice(startIndex, startIndex + query.pageSize);

  return {
    day: query.day,
    dateCairo,
    serverNowUtc: now.toISOString(),
    summary,
    needsAttentionCount,
    needsAttentionPreview: needsAttentionRows.map(mapNeedsAttentionRow),
    items,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages,
    },
  };
}

/**
 * Lists clinic-scoped `MessageEvent` rows that need desk attention, with an
 * optional toggle to include items resolved within the last 7 Cairo days.
 */
export async function listNeedsAttention(
  ctx: AuthContext,
  query: ListNeedsAttentionQuery
): Promise<NeedsAttentionListDto> {
  const db = getTenantDb(ctx);
  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const now = nowUtc();
  const todayCairo = getTodayCairoDateString(now, timeZone);
  const sevenDayCutoffUtc = getCairoDayBounds(
    addDaysToCairoDateString(todayCairo, -6),
    timeZone
  ).startUtc;

  const openFilter = {
    needsAttention: true,
    attentionResolvedAt: null,
  };

  const listWhere = query.includeResolved
    ? {
        OR: [
          openFilter,
          {
            attentionResolvedAt: {
              gte: sevenDayCutoffUtc,
            },
          },
        ],
      }
    : openFilter;

  const [openCount, total, rows] = await Promise.all([
    db.messageEvent.count({ where: openFilter }),
    db.messageEvent.count({ where: listWhere }),
    db.messageEvent.findMany({
      where: listWhere,
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: needsAttentionSelect,
    }),
  ]);

  return {
    items: rows.map(mapNeedsAttentionRow),
    openCount,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
    },
  };
}

/**
 * Atomically resolves a flagged `MessageEvent` for the active clinic.
 * - Throws 404 when the event does not belong to the active clinic.
 * - Throws 409 when the event was never flagged as needing attention.
 * - Returns 200 idempotently with zero extra AuditLog writes when already resolved.
 */
export async function resolveNeedsAttention(
  ctx: AuthContext,
  eventId: string
): Promise<ResolveAttentionResultDto> {
  const db = getTenantDb(ctx);

  return db.$transaction(async (tx) => {
    const existing = await tx.messageEvent.findFirst({
      where: { id: eventId },
      select: {
        id: true,
        needsAttention: true,
        attentionResolvedAt: true,
        attentionResolvedByUserId: true,
        appointmentId: true,
      },
    });

    if (!existing) {
      throw new NotFoundError("Message event was not found.");
    }

    if (existing.attentionResolvedAt !== null) {
      return {
        id: existing.id,
        needsAttention: false,
        attentionResolvedAt: existing.attentionResolvedAt.toISOString(),
        attentionResolvedByUserId: existing.attentionResolvedByUserId,
      };
    }

    if (!existing.needsAttention) {
      throw new ConflictError(
        "This message event was not flagged as needing attention."
      );
    }

    const resolvedAt = nowUtc();
    const updated = await tx.messageEvent.updateMany({
      where: {
        id: eventId,
        needsAttention: true,
        attentionResolvedAt: null,
      },
      data: {
        needsAttention: false,
        attentionResolvedAt: resolvedAt,
        attentionResolvedByUserId: ctx.userId,
      },
    });

    if (updated.count === 1) {
      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "message_event.attention_resolved",
          entityType: "MessageEvent",
          entityId: eventId,
          metadata: {
            appointmentId: existing.appointmentId,
          },
        },
      });

      return {
        id: eventId,
        needsAttention: false,
        attentionResolvedAt: resolvedAt.toISOString(),
        attentionResolvedByUserId: ctx.userId,
      };
    }

    // Another concurrent request resolved the item first; return its saved state idempotently.
    const latest = await tx.messageEvent.findFirst({
      where: { id: eventId },
      select: {
        id: true,
        attentionResolvedAt: true,
        attentionResolvedByUserId: true,
      },
    });

    return {
      id: eventId,
      needsAttention: false,
      attentionResolvedAt: (latest?.attentionResolvedAt ?? resolvedAt).toISOString(),
      attentionResolvedByUserId: latest?.attentionResolvedByUserId ?? ctx.userId,
    };
  });
}
