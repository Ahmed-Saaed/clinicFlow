import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "@/server/auth/session";
import { getTenantDb } from "@/server/db/tenant";
import { parseAppointmentCsv } from "@/server/lib/csv";
import { ConflictError, NotFoundError, ValidationError } from "@/server/lib/errors";
import { DEMO_CSV_MAX_ROWS } from "@/server/services/demo.service";
import { hashPhoneForTombstone, normalizePhoneE164 } from "@/server/lib/phone";
import {
  CLINIC_TIMEZONE,
  getCairoDayBounds,
  nowUtc,
  parseCairoDateTime,
  parseFlexibleCairoDateTime,
} from "@/server/lib/time";

// ============================================================================
// Constants & Zod Schemas
// ============================================================================

export const APPOINTMENT_STATUSES = [
  "BOOKED",
  "CONFIRMED",
  "CANCELLED",
  "NO_SHOW",
  "SEEN",
] as const;

export type AppointmentStatusValue = (typeof APPOINTMENT_STATUSES)[number];

export const APPOINTMENT_SOURCES = ["MANUAL", "IMPORT"] as const;
export type AppointmentSourceValue = (typeof APPOINTMENT_SOURCES)[number];

export const PREFERRED_LOCALES = ["AR", "EN"] as const;
export type PreferredLocaleValue = (typeof PREFERRED_LOCALES)[number];

const uuidSchema = z.string().uuid();

const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format.");

/**
 * Query parameters for `GET /api/appointments`.
 */
export const listAppointmentsQuerySchema = z.object({
  date: dateStringSchema.optional(),
  dateFrom: dateStringSchema.optional(),
  dateTo: dateStringSchema.optional(),
  status: z.enum(APPOINTMENT_STATUSES).optional(),
  doctorId: uuidSchema.optional(),
  q: z.string().trim().max(120).optional(),
  cursor: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ListAppointmentsQuery = z.infer<typeof listAppointmentsQuerySchema>;

/**
 * Payload for `POST /api/appointments` (manual appointment creation).
 * Accepts either Cairo local `date` + `time` OR an ISO `startsAt` timestamp.
 */
export const createAppointmentSchema = z
  .object({
    patientName: z.string().trim().min(2).max(120),
    patientPhone: z.string().trim().min(6).max(32),
    preferredLocale: z.enum(PREFERRED_LOCALES).default("AR"),
    date: z.string().trim().optional(),
    time: z.string().trim().optional(),
    startsAt: z.string().trim().optional(),
    endsAt: z.string().trim().optional().nullable(),
    durationMinutes: z.coerce.number().int().min(5).max(720).optional().nullable(),
    doctorId: uuidSchema.optional().nullable(),
    branchName: z.string().trim().max(120).optional().nullable(),
    operationalNotes: z.string().trim().max(500).optional().nullable(),
  })
  .refine((data) => Boolean(data.startsAt) || Boolean(data.date && data.time), {
    message: "Provide either startsAt or both date and time.",
    path: ["date"],
  });

export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

/**
 * Payload for `PATCH /api/appointments/[appointmentId]`.
 */
export const updateAppointmentSchema = z
  .object({
    date: z.string().trim().optional(),
    time: z.string().trim().optional(),
    startsAt: z.string().trim().optional(),
    endsAt: z.string().trim().optional().nullable(),
    durationMinutes: z.coerce.number().int().min(5).max(720).optional().nullable(),
    doctorId: uuidSchema.optional().nullable(),
    branchName: z.string().trim().max(120).optional().nullable(),
    operationalNotes: z.string().trim().max(500).optional().nullable(),
    status: z.enum(APPOINTMENT_STATUSES).optional(),
  })
  .refine(
    (data) =>
      data.startsAt !== undefined ||
      data.date !== undefined ||
      data.time !== undefined ||
      data.endsAt !== undefined ||
      data.durationMinutes !== undefined ||
      data.doctorId !== undefined ||
      data.branchName !== undefined ||
      data.operationalNotes !== undefined ||
      data.status !== undefined,
    {
      message: "Provide at least one field to update.",
    }
  )
  .refine(
    (data) =>
      (data.date === undefined && data.time === undefined) ||
      (Boolean(data.date) && Boolean(data.time)),
    {
      message: "Provide both date and time when rescheduling.",
      path: ["time"],
    }
  );

export type UpdateAppointmentInput = z.infer<typeof updateAppointmentSchema>;

/**
 * Payload for `POST /api/appointments/import`.
 */
export const importAppointmentsCsvSchema = z.object({
  csvText: z.string().min(1, "CSV content is required."),
  mode: z.enum(["preview", "commit"]).default("preview"),
});

export type ImportAppointmentsCsvInput = z.infer<typeof importAppointmentsCsvSchema>;

/**
 * Payload for `POST /api/doctors`.
 */
export const createDoctorSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  branchName: z.string().trim().max(120).optional().nullable(),
});

export type CreateDoctorInput = z.infer<typeof createDoctorSchema>;

// ============================================================================
// Response DTOs
// ============================================================================

export interface DoctorDto {
  id: string;
  displayName: string;
  branchName: string | null;
  active: boolean;
}

export interface AppointmentDto {
  id: string;
  startsAt: string;
  endsAt: string | null;
  status: AppointmentStatusValue;
  source: AppointmentSourceValue;
  branchName: string | null;
  operationalNotes: string | null;
  statusChangedAt: string | null;
  createdAt: string;
  patient: {
    id: string;
    fullName: string;
    phoneE164: string | null;
    preferredLocale: PreferredLocaleValue;
    messagingOptedOut: boolean;
  };
  doctor: {
    id: string;
    displayName: string;
    branchName: string | null;
  } | null;
}

export interface AppointmentListResult {
  items: AppointmentDto[];
  nextCursor: string | null;
  totalCount: number;
  statusCounts: Record<AppointmentStatusValue, number>;
}

export type CsvImportRowStatus =
  "ready" | "created" | "duplicate" | "tombstoned" | "invalid";

export interface CsvImportRowResult {
  rowNumber: number;
  status: CsvImportRowStatus;
  patientName: string;
  phoneE164: string | null;
  startsAt: string | null;
  endsAt: string | null;
  doctorName: string | null;
  branchName: string | null;
  reason: string | null;
}

export interface CsvImportResult {
  mode: "preview" | "commit";
  totalRows: number;
  readyCount: number;
  createdCount: number;
  duplicateCount: number;
  tombstonedCount: number;
  invalidCount: number;
  rows: CsvImportRowResult[];
}

// ============================================================================
// Internal Helpers
// ============================================================================

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function resolveStartAndEndUtc(
  input: {
    date?: string;
    time?: string;
    startsAt?: string;
    endsAt?: string | null;
    durationMinutes?: number | null;
  },
  timeZone: string
): { startsAtUtc: Date; endsAtUtc: Date | null } {
  const startsAtUtc = input.startsAt
    ? parseFlexibleCairoDateTime(input.startsAt, timeZone)
    : parseCairoDateTime(input.date!, input.time!, timeZone);

  let endsAtUtc: Date | null = null;
  if (input.endsAt) {
    endsAtUtc = parseFlexibleCairoDateTime(input.endsAt, timeZone);
  } else if (input.durationMinutes !== undefined && input.durationMinutes !== null) {
    endsAtUtc = new Date(startsAtUtc.getTime() + input.durationMinutes * 60_000);
  }

  if (endsAtUtc && endsAtUtc.getTime() <= startsAtUtc.getTime()) {
    throw new ValidationError("Appointment end time must be after start time.");
  }

  return { startsAtUtc, endsAtUtc };
}

function parseLocaleHint(raw: string): PreferredLocaleValue {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "en" || normalized === "english" || normalized === "انجليزي") {
    return "EN";
  }
  return "AR";
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

function serializeAppointment(record: {
  id: string;
  startsAt: Date;
  endsAt: Date | null;
  status: AppointmentStatusValue;
  source: AppointmentSourceValue;
  branchName: string | null;
  operationalNotes: string | null;
  statusChangedAt: Date | null;
  createdAt: Date;
  patient: {
    id: string;
    fullName: string;
    phoneE164: string | null;
    preferredLocale: PreferredLocaleValue;
    messagingOptedOut: boolean;
  };
  doctor: {
    id: string;
    displayName: string;
    branchName: string | null;
  } | null;
}): AppointmentDto {
  return {
    id: record.id,
    startsAt: record.startsAt.toISOString(),
    endsAt: record.endsAt ? record.endsAt.toISOString() : null,
    status: record.status,
    source: record.source,
    branchName: record.branchName,
    operationalNotes: record.operationalNotes,
    statusChangedAt: record.statusChangedAt
      ? record.statusChangedAt.toISOString()
      : null,
    createdAt: record.createdAt.toISOString(),
    patient: {
      id: record.patient.id,
      fullName: record.patient.fullName,
      phoneE164: record.patient.phoneE164,
      preferredLocale: record.patient.preferredLocale,
      messagingOptedOut: record.patient.messagingOptedOut,
    },
    doctor: record.doctor
      ? {
          id: record.doctor.id,
          displayName: record.doctor.displayName,
          branchName: record.doctor.branchName,
        }
      : null,
  };
}

// ============================================================================
// Doctors Directory Service
// ============================================================================

/**
 * Lists active doctors for the authenticated clinic workspace.
 */
export async function listDoctors(ctx: AuthContext): Promise<DoctorDto[]> {
  const tenantDb = getTenantDb(ctx);
  const doctors = await tenantDb.doctor.findMany({
    where: { active: true },
    orderBy: [{ displayName: "asc" }],
    select: {
      id: true,
      displayName: true,
      branchName: true,
      active: true,
    },
  });

  return doctors;
}

/**
 * Creates a new doctor entry in the authenticated clinic workspace.
 */
export async function createDoctor(
  ctx: AuthContext,
  rawInput: CreateDoctorInput
): Promise<DoctorDto> {
  const input = createDoctorSchema.parse(rawInput);
  const tenantDb = getTenantDb(ctx);

  return tenantDb.$transaction(async (tx) => {
    const existing = await tx.doctor.findFirst({
      where: {
        displayName: { equals: input.displayName, mode: "insensitive" },
      },
      select: { id: true, displayName: true, branchName: true, active: true },
    });

    if (existing) {
      if (!existing.active) {
        const reactivated = await tx.doctor.update({
          where: { id: existing.id },
          data: {
            active: true,
            branchName: normalizeOptionalText(input.branchName) ?? existing.branchName,
          },
          select: { id: true, displayName: true, branchName: true, active: true },
        });
        return reactivated;
      }
      throw new ConflictError("A doctor with this name already exists.");
    }

    const created = await tx.doctor.create({
      data: {
        clinicId: ctx.clinicId,
        displayName: input.displayName,
        branchName: normalizeOptionalText(input.branchName),
        active: true,
      },
      select: { id: true, displayName: true, branchName: true, active: true },
    });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "doctor.created",
        entityType: "doctor",
        entityId: created.id,
        metadata: { hasBranch: Boolean(created.branchName) },
      },
    });

    return created;
  });
}

// ============================================================================
// Appointments CRUD Service
// ============================================================================

/**
 * Lists appointments for the active clinic with Cairo calendar date filtering,
 * status/doctor/search filters, and cursor pagination.
 */
export async function listAppointments(
  ctx: AuthContext,
  rawQuery: Partial<ListAppointmentsQuery> = {}
): Promise<AppointmentListResult> {
  const query = listAppointmentsQuerySchema.parse(rawQuery);
  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const tenantDb = getTenantDb(ctx);

  const where: Prisma.AppointmentWhereInput = {};

  // Build UTC timestamp bounds from clinic-local calendar dates.
  if (query.date) {
    const { startUtc, endUtcExclusive } = getCairoDayBounds(query.date, timeZone);
    where.startsAt = { gte: startUtc, lt: endUtcExclusive };
  } else if (query.dateFrom || query.dateTo) {
    const range: Prisma.DateTimeFilter = {};
    if (query.dateFrom) {
      range.gte = getCairoDayBounds(query.dateFrom, timeZone).startUtc;
    }
    if (query.dateTo) {
      range.lt = getCairoDayBounds(query.dateTo, timeZone).endUtcExclusive;
    }
    where.startsAt = range;
  }

  if (query.doctorId) {
    where.doctorId = query.doctorId;
  }

  if (query.q && query.q.length > 0) {
    const searchTerm = query.q;
    // Also attempt E.164 normalization so typing "0100..." matches "+20100...".
    let normalizedPhoneSearch: string | null = null;
    try {
      normalizedPhoneSearch = normalizePhoneE164(searchTerm);
    } catch {
      normalizedPhoneSearch = null;
    }

    const phoneFilters: Prisma.PatientWhereInput[] = [
      { phoneE164: { contains: searchTerm, mode: "insensitive" } },
    ];
    if (normalizedPhoneSearch) {
      phoneFilters.push({ phoneE164: { equals: normalizedPhoneSearch } });
    }

    where.OR = [
      { patient: { fullName: { contains: searchTerm, mode: "insensitive" } } },
      ...phoneFilters.map((filter) => ({ patient: filter })),
      { branchName: { contains: searchTerm, mode: "insensitive" } },
      { doctor: { displayName: { contains: searchTerm, mode: "insensitive" } } },
    ];
  }

  // Keep a base filter without `status` so summary counts stay accurate for the active date/search.
  const baseWhereWithoutStatus: Prisma.AppointmentWhereInput = { ...where };
  if (query.status) {
    where.status = query.status;
  }

  const [rows, totalCount, groupedCounts] = await Promise.all([
    tenantDb.appointment.findMany({
      where,
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        source: true,
        branchName: true,
        operationalNotes: true,
        statusChangedAt: true,
        createdAt: true,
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
      },
    }),
    tenantDb.appointment.count({ where }),
    tenantDb.appointment.groupBy({
      by: ["status"],
      where: baseWhereWithoutStatus,
      _count: { _all: true },
    }),
  ]);

  let nextCursor: string | null = null;
  if (rows.length > query.limit) {
    rows.pop();
    nextCursor = rows[rows.length - 1]?.id ?? null;
  }

  const statusCounts: Record<AppointmentStatusValue, number> = {
    BOOKED: 0,
    CONFIRMED: 0,
    CANCELLED: 0,
    NO_SHOW: 0,
    SEEN: 0,
  };

  for (const row of groupedCounts) {
    statusCounts[row.status] = row._count._all;
  }

  return {
    items: rows.map(serializeAppointment),
    nextCursor,
    totalCount,
    statusCounts,
  };
}

/**
 * Creates a single manual appointment in the active clinic workspace.
 * Enforces phone normalization, tombstone checks, patient upsert + consent logging,
 * doctor verification, duplicate protection, and non-PII audit logging.
 */
export async function createAppointment(
  ctx: AuthContext,
  rawInput: CreateAppointmentInput
): Promise<AppointmentDto> {
  const input = createAppointmentSchema.parse(rawInput);
  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const phoneE164 = normalizePhoneE164(input.patientPhone);
  const phoneHash = hashPhoneForTombstone(ctx.clinicId, phoneE164);
  const { startsAtUtc, endsAtUtc } = resolveStartAndEndUtc(input, timeZone);

  const tenantDb = getTenantDb(ctx);

  try {
    return await tenantDb.$transaction(async (tx) => {
      // 1. Refuse tombstoned phone numbers so deleted or permanently opted-out numbers are never recreated.
      const tombstone = await tx.phoneTombstone.findFirst({
        where: { phoneHash },
        select: { id: true },
      });
      if (tombstone) {
        throw new ConflictError(
          "This phone number is permanently opted out or deleted and cannot be scheduled."
        );
      }

      // 2. Verify doctor belongs to this clinic if provided.
      let resolvedDoctorId: string | null = null;
      let fallbackBranchName: string | null = null;
      if (input.doctorId) {
        const doctor = await tx.doctor.findFirst({
          where: { id: input.doctorId, active: true },
          select: { id: true, branchName: true },
        });
        if (!doctor) {
          throw new NotFoundError("Selected doctor was not found in this clinic.");
        }
        resolvedDoctorId = doctor.id;
        fallbackBranchName = doctor.branchName;
      }

      // 3. Upsert patient by (clinicId, phoneE164).
      let patient = await tx.patient.findFirst({
        where: { phoneE164 },
        select: {
          id: true,
          fullName: true,
          preferredLocale: true,
          archivedAt: true,
        },
      });

      if (!patient) {
        patient = await tx.patient.create({
          data: {
            clinicId: ctx.clinicId,
            fullName: input.patientName,
            phoneE164,
            preferredLocale: input.preferredLocale,
          },
          select: {
            id: true,
            fullName: true,
            preferredLocale: true,
            archivedAt: true,
          },
        });

        await tx.patientConsent.create({
          data: {
            clinicId: ctx.clinicId,
            patientId: patient.id,
            purpose: "APPOINTMENT_ADMIN",
            granted: true,
            source: "DESK_MANUAL",
            recordedByUserId: ctx.userId,
          },
        });
      } else if (patient.archivedAt !== null) {
        // Unarchive returning patient cleanly while keeping historical consent/opt-out flags intact.
        patient = await tx.patient.update({
          where: { id: patient.id },
          data: {
            archivedAt: null,
            fullName: input.patientName,
            preferredLocale: input.preferredLocale,
          },
          select: {
            id: true,
            fullName: true,
            preferredLocale: true,
            archivedAt: true,
          },
        });
      }

      // 4. Guard against duplicate appointment on (clinicId, patientId, startsAt).
      const duplicate = await tx.appointment.findFirst({
        where: {
          patientId: patient.id,
          startsAt: startsAtUtc,
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictError(
          "An appointment already exists for this patient at the same start time."
        );
      }

      // 5. Create appointment record.
      const created = await tx.appointment.create({
        data: {
          clinicId: ctx.clinicId,
          patientId: patient.id,
          doctorId: resolvedDoctorId,
          branchName: normalizeOptionalText(input.branchName) ?? fallbackBranchName,
          startsAt: startsAtUtc,
          endsAt: endsAtUtc,
          status: "BOOKED",
          source: "MANUAL",
          operationalNotes: normalizeOptionalText(input.operationalNotes),
        },
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          status: true,
          source: true,
          branchName: true,
          operationalNotes: true,
          statusChangedAt: true,
          createdAt: true,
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
        },
      });

      // 6. Append non-PII audit log.
      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "appointment.created",
          entityType: "appointment",
          entityId: created.id,
          metadata: {
            source: "MANUAL",
            status: created.status,
            hasDoctor: Boolean(created.doctor),
          },
        },
      });

      return serializeAppointment(created);
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError(
        "An appointment already exists for this patient at the same start time."
      );
    }
    throw error;
  }
}

/**
 * Updates, reschedules, cancels, or changes the status of an existing appointment.
 * Enforces that NO_SHOW cannot be applied to a future appointment and cancels any
 * scheduled reminders when an appointment is cancelled.
 */
export async function updateAppointment(
  ctx: AuthContext,
  appointmentId: string,
  rawInput: UpdateAppointmentInput
): Promise<AppointmentDto> {
  const validId = uuidSchema.safeParse(appointmentId);
  if (!validId.success) {
    throw new ValidationError("Invalid appointment ID.");
  }

  const input = updateAppointmentSchema.parse(rawInput);
  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const tenantDb = getTenantDb(ctx);

  try {
    return await tenantDb.$transaction(async (tx) => {
      const existing = await tx.appointment.findFirst({
        where: { id: validId.data },
        select: {
          id: true,
          patientId: true,
          startsAt: true,
          endsAt: true,
          status: true,
          doctorId: true,
          branchName: true,
          operationalNotes: true,
        },
      });

      if (!existing) {
        throw new NotFoundError("Appointment not found.");
      }

      // Resolve updated schedule if date/time/startsAt/endsAt/duration changed.
      let nextStartsAt = existing.startsAt;
      let nextEndsAt = existing.endsAt;

      const isRescheduling =
        input.startsAt !== undefined ||
        (input.date !== undefined && input.time !== undefined);

      if (isRescheduling) {
        const resolved = resolveStartAndEndUtc(
          {
            date: input.date,
            time: input.time,
            startsAt: input.startsAt,
            endsAt: input.endsAt,
            durationMinutes: input.durationMinutes,
          },
          timeZone
        );
        nextStartsAt = resolved.startsAtUtc;
        // Preserve existing duration if neither endsAt nor durationMinutes was passed.
        if (input.endsAt !== undefined || input.durationMinutes !== undefined) {
          nextEndsAt = resolved.endsAtUtc;
        } else if (existing.endsAt) {
          const priorDurationMs =
            existing.endsAt.getTime() - existing.startsAt.getTime();
          nextEndsAt =
            priorDurationMs > 0
              ? new Date(nextStartsAt.getTime() + priorDurationMs)
              : null;
        }
      } else if (input.endsAt !== undefined) {
        nextEndsAt = input.endsAt
          ? parseFlexibleCairoDateTime(input.endsAt, timeZone)
          : null;
      } else if (input.durationMinutes !== undefined) {
        nextEndsAt =
          input.durationMinutes !== null
            ? new Date(nextStartsAt.getTime() + input.durationMinutes * 60_000)
            : null;
      }

      if (nextEndsAt && nextEndsAt.getTime() <= nextStartsAt.getTime()) {
        throw new ValidationError("Appointment end time must be after start time.");
      }

      // Enforce FR-25: NO_SHOW cannot be applied to a future appointment.
      const nextStatus = input.status ?? existing.status;
      if (nextStatus === "NO_SHOW" && nextStartsAt.getTime() > nowUtc().getTime()) {
        throw new ValidationError("Cannot mark a future appointment as no-show.");
      }

      // Verify updated doctor belongs to this clinic if changed.
      let nextDoctorId = existing.doctorId;
      if (input.doctorId !== undefined) {
        if (input.doctorId === null) {
          nextDoctorId = null;
        } else {
          const doctor = await tx.doctor.findFirst({
            where: { id: input.doctorId, active: true },
            select: { id: true },
          });
          if (!doctor) {
            throw new NotFoundError("Selected doctor was not found in this clinic.");
          }
          nextDoctorId = doctor.id;
        }
      }

      // If start time changed, check duplicate (clinicId, patientId, startsAt).
      if (nextStartsAt.getTime() !== existing.startsAt.getTime()) {
        const conflict = await tx.appointment.findFirst({
          where: {
            patientId: existing.patientId,
            startsAt: nextStartsAt,
            id: { not: existing.id },
          },
          select: { id: true },
        });
        if (conflict) {
          throw new ConflictError(
            "An appointment already exists for this patient at the new start time."
          );
        }
      }

      const statusChanged =
        input.status !== undefined && input.status !== existing.status;

      const updateData: Prisma.AppointmentUpdateInput = {
        startsAt: nextStartsAt,
        endsAt: nextEndsAt,
        status: nextStatus,
        branchName:
          input.branchName !== undefined
            ? normalizeOptionalText(input.branchName)
            : existing.branchName,
        operationalNotes:
          input.operationalNotes !== undefined
            ? normalizeOptionalText(input.operationalNotes)
            : existing.operationalNotes,
        ...(statusChanged
          ? {
              statusChangedAt: nowUtc(),
              statusChangeSource: "MANUAL",
              statusChangedByMembership: {
                connect: {
                  clinicId_userId: {
                    clinicId: ctx.clinicId,
                    userId: ctx.userId,
                  },
                },
              },
            }
          : {}),
      };

      if (input.doctorId !== undefined) {
        if (nextDoctorId === null) {
          updateData.doctor = { disconnect: true };
        } else {
          updateData.doctor = {
            connect: {
              clinicId_id: {
                clinicId: ctx.clinicId,
                id: nextDoctorId,
              },
            },
          };
        }
      }

      const updated = await tx.appointment.update({
        where: { id: existing.id },
        data: updateData,
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          status: true,
          source: true,
          branchName: true,
          operationalNotes: true,
          statusChangedAt: true,
          createdAt: true,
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
        },
      });

      // Suppress any scheduled reminders when an appointment is cancelled.
      if (statusChanged && nextStatus === "CANCELLED") {
        await tx.reminder.updateMany({
          where: {
            appointmentId: existing.id,
            status: "SCHEDULED",
          },
          data: {
            status: "CANCELLED",
            skipReason: "APPOINTMENT_CANCELLED",
          },
        });
      }

      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: statusChanged ? "appointment.status_changed" : "appointment.updated",
          entityType: "appointment",
          entityId: updated.id,
          metadata: {
            previousStatus: existing.status,
            status: updated.status,
            rescheduled: nextStartsAt.getTime() !== existing.startsAt.getTime(),
          },
        },
      });

      return serializeAppointment(updated);
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new ConflictError(
        "An appointment already exists for this patient at the new start time."
      );
    }
    throw error;
  }
}

// ============================================================================
// CSV Batch Import Service (Preview & Commit)
// ============================================================================

interface ValidatedImportCandidate {
  rowNumber: number;
  patientName: string;
  phoneE164: string;
  phoneHash: string;
  preferredLocale: PreferredLocaleValue;
  startsAtUtc: Date;
  endsAtUtc: Date | null;
  doctorName: string | null;
  branchName: string | null;
  operationalNotes: string | null;
  dedupeKey: string;
}

/**
 * Evaluates an uploaded CSV in either `preview` mode (read-only dry run) or
 * `commit` mode (transactional insert of ready rows with duplicate and tombstone protection).
 *
 * Duplicate matching key: `(clinicId, normalizedPhoneE164, startsAtUtc)`.
 * Re-importing the exact same CSV file creates zero duplicates.
 */
export async function importAppointmentsCsv(
  ctx: AuthContext,
  rawInput: ImportAppointmentsCsvInput,
  requestId: string
): Promise<CsvImportResult> {
  const input = importAppointmentsCsvSchema.parse(rawInput);
  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const parsed = parseAppointmentCsv(input.csvText);
  if (ctx.activeClinic.isDemo && parsed.rows.length > DEMO_CSV_MAX_ROWS) {
    throw new ValidationError(
      `Demo sandbox CSV imports are limited to ${DEMO_CSV_MAX_ROWS} rows per file.`
    );
  }
  const tenantDb = getTenantDb(ctx);

  // Step 1: Parse and validate each row independently without DB calls.
  const rowResults = new Map<number, CsvImportRowResult>();
  const validCandidates: ValidatedImportCandidate[] = [];
  const seenKeysInFile = new Set<string>();

  for (const row of parsed.rows) {
    const patientName = row.patientName.trim();
    if (patientName.length < 2) {
      rowResults.set(row.rowNumber, {
        rowNumber: row.rowNumber,
        status: "invalid",
        patientName,
        phoneE164: null,
        startsAt: null,
        endsAt: null,
        doctorName: normalizeOptionalText(row.doctorName),
        branchName: normalizeOptionalText(row.branchName),
        reason: "Patient name must be at least 2 characters.",
      });
      continue;
    }

    let phoneE164: string;
    try {
      phoneE164 = normalizePhoneE164(row.patientPhone);
    } catch (error) {
      rowResults.set(row.rowNumber, {
        rowNumber: row.rowNumber,
        status: "invalid",
        patientName,
        phoneE164: null,
        startsAt: null,
        endsAt: null,
        doctorName: normalizeOptionalText(row.doctorName),
        branchName: normalizeOptionalText(row.branchName),
        reason: error instanceof Error ? error.message : "Invalid phone number.",
      });
      continue;
    }

    let startsAtUtc: Date;
    let endsAtUtc: Date | null = null;
    try {
      const durationMinutes =
        row.durationMinutes.length > 0 ? Number(row.durationMinutes) : null;
      if (
        durationMinutes !== null &&
        (!Number.isInteger(durationMinutes) ||
          durationMinutes < 5 ||
          durationMinutes > 720)
      ) {
        throw new ValidationError(
          "Duration must be a whole number between 5 and 720 minutes."
        );
      }

      if (row.startsAt.length > 0) {
        const resolved = resolveStartAndEndUtc(
          {
            startsAt: row.startsAt,
            endsAt: row.endsAt.length > 0 ? row.endsAt : null,
            durationMinutes,
          },
          timeZone
        );
        startsAtUtc = resolved.startsAtUtc;
        endsAtUtc = resolved.endsAtUtc;
      } else if (row.date.length > 0 && row.time.length > 0) {
        const resolved = resolveStartAndEndUtc(
          {
            date: row.date,
            time: row.time,
            endsAt:
              row.endsAt.length > 0
                ? row.endsAt.includes("-") || row.endsAt.includes("/")
                  ? row.endsAt
                  : `${row.date} ${row.endsAt}`
                : null,
            durationMinutes,
          },
          timeZone
        );
        startsAtUtc = resolved.startsAtUtc;
        endsAtUtc = resolved.endsAtUtc;
      } else {
        throw new ValidationError("Both date and time (or starts_at) are required.");
      }
    } catch (error) {
      rowResults.set(row.rowNumber, {
        rowNumber: row.rowNumber,
        status: "invalid",
        patientName,
        phoneE164,
        startsAt: null,
        endsAt: null,
        doctorName: normalizeOptionalText(row.doctorName),
        branchName: normalizeOptionalText(row.branchName),
        reason: error instanceof Error ? error.message : "Invalid date or time.",
      });
      continue;
    }

    const dedupeKey = `${phoneE164}|${startsAtUtc.toISOString()}`;
    if (seenKeysInFile.has(dedupeKey)) {
      rowResults.set(row.rowNumber, {
        rowNumber: row.rowNumber,
        status: "duplicate",
        patientName,
        phoneE164,
        startsAt: startsAtUtc.toISOString(),
        endsAt: endsAtUtc ? endsAtUtc.toISOString() : null,
        doctorName: normalizeOptionalText(row.doctorName),
        branchName: normalizeOptionalText(row.branchName),
        reason: "Duplicate of an earlier row in this CSV file.",
      });
      continue;
    }
    seenKeysInFile.add(dedupeKey);

    validCandidates.push({
      rowNumber: row.rowNumber,
      patientName,
      phoneE164,
      phoneHash: hashPhoneForTombstone(ctx.clinicId, phoneE164),
      preferredLocale: parseLocaleHint(row.preferredLocale),
      startsAtUtc,
      endsAtUtc,
      doctorName: normalizeOptionalText(row.doctorName),
      branchName: normalizeOptionalText(row.branchName),
      operationalNotes:
        normalizeOptionalText(row.operationalNotes)?.slice(0, 500) ?? null,
      dedupeKey,
    });
  }

  // Step 2: Check tombstones and existing appointments in bulk.
  const uniquePhoneHashes = Array.from(
    new Set(validCandidates.map((c) => c.phoneHash))
  );
  const uniquePhones = Array.from(new Set(validCandidates.map((c) => c.phoneE164)));
  const uniqueStartTimes = Array.from(
    new Set(validCandidates.map((c) => c.startsAtUtc.getTime()))
  ).map((ms) => new Date(ms));

  const [tombstones, existingPatients] = await Promise.all([
    uniquePhoneHashes.length > 0
      ? tenantDb.phoneTombstone.findMany({
          where: { phoneHash: { in: uniquePhoneHashes } },
          select: { phoneHash: true },
        })
      : Promise.resolve([]),
    uniquePhones.length > 0
      ? tenantDb.patient.findMany({
          where: { phoneE164: { in: uniquePhones } },
          select: { id: true, phoneE164: true },
        })
      : Promise.resolve([]),
  ]);

  const tombstonedHashSet = new Set(tombstones.map((t) => t.phoneHash));
  const phoneToPatientId = new Map<string, string>();
  for (const p of existingPatients) {
    if (p.phoneE164) {
      phoneToPatientId.set(p.phoneE164, p.id);
    }
  }

  const existingPatientIds = Array.from(phoneToPatientId.values());
  const existingAppointments =
    existingPatientIds.length > 0 && uniqueStartTimes.length > 0
      ? await tenantDb.appointment.findMany({
          where: {
            patientId: { in: existingPatientIds },
            startsAt: { in: uniqueStartTimes },
          },
          select: { patientId: true, startsAt: true },
        })
      : [];

  const existingAppointmentKeySet = new Set(
    existingAppointments.map((a) => `${a.patientId}|${a.startsAt.toISOString()}`)
  );

  const readyCandidates: ValidatedImportCandidate[] = [];

  for (const candidate of validCandidates) {
    if (tombstonedHashSet.has(candidate.phoneHash)) {
      rowResults.set(candidate.rowNumber, {
        rowNumber: candidate.rowNumber,
        status: "tombstoned",
        patientName: candidate.patientName,
        phoneE164: candidate.phoneE164,
        startsAt: candidate.startsAtUtc.toISOString(),
        endsAt: candidate.endsAtUtc ? candidate.endsAtUtc.toISOString() : null,
        doctorName: candidate.doctorName,
        branchName: candidate.branchName,
        reason: "Phone number is tombstoned (deleted or permanently opted out).",
      });
      continue;
    }

    const existingPatientId = phoneToPatientId.get(candidate.phoneE164);
    if (
      existingPatientId &&
      existingAppointmentKeySet.has(
        `${existingPatientId}|${candidate.startsAtUtc.toISOString()}`
      )
    ) {
      rowResults.set(candidate.rowNumber, {
        rowNumber: candidate.rowNumber,
        status: "duplicate",
        patientName: candidate.patientName,
        phoneE164: candidate.phoneE164,
        startsAt: candidate.startsAtUtc.toISOString(),
        endsAt: candidate.endsAtUtc ? candidate.endsAtUtc.toISOString() : null,
        doctorName: candidate.doctorName,
        branchName: candidate.branchName,
        reason: "Appointment already exists for this patient and start time.",
      });
      continue;
    }

    readyCandidates.push(candidate);
    rowResults.set(candidate.rowNumber, {
      rowNumber: candidate.rowNumber,
      status: "ready",
      patientName: candidate.patientName,
      phoneE164: candidate.phoneE164,
      startsAt: candidate.startsAtUtc.toISOString(),
      endsAt: candidate.endsAtUtc ? candidate.endsAtUtc.toISOString() : null,
      doctorName: candidate.doctorName,
      branchName: candidate.branchName,
      reason: null,
    });
  }

  // Step 3: Commit ready rows inside a clinic-scoped transaction if mode === "commit".
  let createdCount = 0;

  if (input.mode === "commit" && readyCandidates.length > 0) {
    await tenantDb.$transaction(
      async (tx) => {
        // Resolve or create doctors referenced in the CSV.
        const existingDoctors = await tx.doctor.findMany({
          select: { id: true, displayName: true },
        });
        const doctorNameToId = new Map<string, string>();
        for (const doc of existingDoctors) {
          doctorNameToId.set(doc.displayName.trim().toLowerCase(), doc.id);
        }

        const uniqueDoctorNames = Array.from(
          new Set(
            readyCandidates
              .map((c) => c.doctorName)
              .filter((name): name is string => Boolean(name))
          )
        );

        for (const doctorName of uniqueDoctorNames) {
          const key = doctorName.trim().toLowerCase();
          if (!doctorNameToId.has(key)) {
            const createdDoctor = await tx.doctor.create({
              data: {
                clinicId: ctx.clinicId,
                displayName: doctorName,
                active: true,
              },
              select: { id: true },
            });
            doctorNameToId.set(key, createdDoctor.id);
          }
        }

        // Upsert patients (creating APPOINTMENT_ADMIN consent for new patients).
        const txPhoneToPatientId = new Map<string, string>(phoneToPatientId);

        for (const candidate of readyCandidates) {
          let patientId = txPhoneToPatientId.get(candidate.phoneE164);

          if (!patientId) {
            const existingTxPatient = await tx.patient.findFirst({
              where: { phoneE164: candidate.phoneE164 },
              select: { id: true },
            });

            if (existingTxPatient) {
              patientId = existingTxPatient.id;
            } else {
              const createdPatient = await tx.patient.create({
                data: {
                  clinicId: ctx.clinicId,
                  fullName: candidate.patientName,
                  phoneE164: candidate.phoneE164,
                  preferredLocale: candidate.preferredLocale,
                },
                select: { id: true },
              });

              await tx.patientConsent.create({
                data: {
                  clinicId: ctx.clinicId,
                  patientId: createdPatient.id,
                  purpose: "APPOINTMENT_ADMIN",
                  granted: true,
                  source: "CSV_IMPORT",
                  recordedByUserId: ctx.userId,
                },
              });

              patientId = createdPatient.id;
            }

            txPhoneToPatientId.set(candidate.phoneE164, patientId);
          }

          const doctorId = candidate.doctorName
            ? (doctorNameToId.get(candidate.doctorName.trim().toLowerCase()) ?? null)
            : null;

          // Final duplicate check inside transaction for concurrency safety.
          const alreadyExists = await tx.appointment.findFirst({
            where: {
              patientId,
              startsAt: candidate.startsAtUtc,
            },
            select: { id: true },
          });

          if (alreadyExists) {
            rowResults.set(candidate.rowNumber, {
              rowNumber: candidate.rowNumber,
              status: "duplicate",
              patientName: candidate.patientName,
              phoneE164: candidate.phoneE164,
              startsAt: candidate.startsAtUtc.toISOString(),
              endsAt: candidate.endsAtUtc ? candidate.endsAtUtc.toISOString() : null,
              doctorName: candidate.doctorName,
              branchName: candidate.branchName,
              reason: "Appointment already exists for this patient and start time.",
            });
            continue;
          }

          await tx.appointment.create({
            data: {
              clinicId: ctx.clinicId,
              patientId,
              doctorId,
              branchName: candidate.branchName,
              startsAt: candidate.startsAtUtc,
              endsAt: candidate.endsAtUtc,
              status: "BOOKED",
              source: "IMPORT",
              operationalNotes: candidate.operationalNotes,
            },
          });

          createdCount += 1;
          rowResults.set(candidate.rowNumber, {
            rowNumber: candidate.rowNumber,
            status: "created",
            patientName: candidate.patientName,
            phoneE164: candidate.phoneE164,
            startsAt: candidate.startsAtUtc.toISOString(),
            endsAt: candidate.endsAtUtc ? candidate.endsAtUtc.toISOString() : null,
            doctorName: candidate.doctorName,
            branchName: candidate.branchName,
            reason: null,
          });
        }

        // Record one non-PII batch audit event for the CSV import.
        await tx.auditLog.create({
          data: {
            clinicId: ctx.clinicId,
            actorUserId: ctx.userId,
            actorSource: "MANUAL",
            action: "appointments.csv_imported",
            entityType: "appointment_batch",
            entityId: requestId,
            metadata: {
              totalRows: parsed.rows.length,
              createdCount,
              duplicateCount: Array.from(rowResults.values()).filter(
                (r) => r.status === "duplicate"
              ).length,
              tombstonedCount: Array.from(rowResults.values()).filter(
                (r) => r.status === "tombstoned"
              ).length,
              invalidCount: Array.from(rowResults.values()).filter(
                (r) => r.status === "invalid"
              ).length,
            },
          },
        });
      },
      { timeout: 30_000 }
    );
  }

  const orderedRows = Array.from(rowResults.values()).sort(
    (a, b) => a.rowNumber - b.rowNumber
  );

  const readyCount = orderedRows.filter((r) => r.status === "ready").length;
  const duplicateCount = orderedRows.filter((r) => r.status === "duplicate").length;
  const tombstonedCount = orderedRows.filter((r) => r.status === "tombstoned").length;
  const invalidCount = orderedRows.filter((r) => r.status === "invalid").length;

  return {
    mode: input.mode,
    totalRows: orderedRows.length,
    readyCount,
    createdCount,
    duplicateCount,
    tombstonedCount,
    invalidCount,
    rows: orderedRows,
  };
}
