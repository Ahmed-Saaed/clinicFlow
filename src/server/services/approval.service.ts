import type { ApprovalStatus, ChaseTaskStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { resolveEffectivePermissions } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { getTenantDb } from "@/server/db/tenant";
import { ConflictError, NotFoundError, ValidationError } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { normalizePhoneE164 } from "@/server/lib/phone";
import { nowUtc, toClinicLocalDate, toIsoUtc } from "@/server/lib/time";

const MS_PER_HOUR = 3_600_000;
const OPEN_APPROVAL_STATUSES: readonly ApprovalStatus[] = ["REQUESTED", "CHASING"];
const CLOSED_APPROVAL_STATUSES: readonly ApprovalStatus[] = [
  "APPROVED",
  "REJECTED",
  "ABANDONED",
];

/**
 * Validated UUID schema for approval request route parameters.
 */
export const approvalIdSchema = z.string().uuid("Invalid approval request ID.");

const optionalTrimmedString = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .nullable()
    .optional()
    .transform((value) => {
      if (value === undefined) return undefined;
      if (value === null || value.length === 0) return null;
      return value;
    });

const optionalIsoDateTimeSchema = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null || value.length === 0) return null;
    return value;
  })
  .refine(
    (value) => {
      if (value === undefined || value === null) return true;
      const parsed = new Date(value);
      return !Number.isNaN(parsed.getTime());
    },
    { message: "Timestamp must be a valid ISO 8601 date-time string." }
  );

/**
 * Query parameters for `GET /api/approval-requests`.
 */
export const listApprovalRequestsQuerySchema = z.object({
  status: z
    .enum([
      "ALL",
      "OPEN",
      "CLOSED",
      "OVERDUE",
      "REQUESTED",
      "CHASING",
      "APPROVED",
      "REJECTED",
      "ABANDONED",
    ])
    .optional()
    .default("ALL"),
  insurerId: z.string().uuid().optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ListApprovalRequestsQuery = z.infer<typeof listApprovalRequestsQuerySchema>;

/**
 * Query parameters for `GET /api/approval-requests/chase-list`.
 */
export const listChaseListQuerySchema = z.object({
  insurerId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export type ListChaseListQuery = z.infer<typeof listChaseListQuerySchema>;

/**
 * Strict input schema for creating an approval request (`POST /api/approval-requests`).
 * Uses `.strict()` so any unexpected clinical field (diagnosis, notes, attachments)
 * is rejected loudly at the API boundary.
 */
export const createApprovalRequestSchema = z
  .object({
    patientId: z.string().uuid("Invalid patient ID.").optional(),
    patient: z
      .object({
        fullName: z
          .string()
          .trim()
          .min(1, "Patient name is required.")
          .max(120, "Patient name must be 120 characters or fewer."),
        phone: z
          .string()
          .trim()
          .min(1, "Patient phone is required.")
          .max(40, "Patient phone is too long."),
      })
      .strict()
      .optional(),
    insurerId: z.string().uuid("Insurer is required."),
    serviceCode: z
      .string()
      .trim()
      .min(1, "Insurer service code is required.")
      .max(64, "Service code must be 64 characters or fewer."),
    requestedAt: optionalIsoDateTimeSchema,
    promisedTurnaroundHours: z.coerce
      .number()
      .int("Promised turnaround hours must be a whole number.")
      .min(1, "Promised turnaround hours must be at least 1.")
      .max(720, "Promised turnaround hours must be 720 or fewer.")
      .optional(),
    insurerReference: optionalTrimmedString(100, "Insurer reference"),
    nextChaseAt: optionalIsoDateTimeSchema,
  })
  .strict()
  .refine((data) => Boolean(data.patientId) !== Boolean(data.patient), {
    message: "Provide either an existing patientId or a new patient name and phone.",
  });

export type CreateApprovalRequestInput = z.infer<typeof createApprovalRequestSchema>;

/**
 * Strict input schema for updating operational metadata on an open approval request
 * (`PATCH /api/approval-requests/[approvalId]`).
 */
export const updateApprovalRequestSchema = z
  .object({
    serviceCode: z
      .string()
      .trim()
      .min(1, "Insurer service code is required.")
      .max(64, "Service code must be 64 characters or fewer.")
      .optional(),
    promisedTurnaroundHours: z.coerce
      .number()
      .int("Promised turnaround hours must be a whole number.")
      .min(1, "Promised turnaround hours must be at least 1.")
      .max(720, "Promised turnaround hours must be 720 or fewer.")
      .optional(),
    insurerReference: optionalTrimmedString(100, "Insurer reference"),
    nextChaseAt: optionalIsoDateTimeSchema,
  })
  .strict()
  .refine(
    (data) =>
      data.serviceCode !== undefined ||
      data.promisedTurnaroundHours !== undefined ||
      data.insurerReference !== undefined ||
      data.nextChaseAt !== undefined,
    { message: "At least one approval field must be provided." }
  );

export type UpdateApprovalRequestInput = z.infer<typeof updateApprovalRequestSchema>;

/**
 * Strict input schema for closing an approval request
 * (`PATCH /api/approval-requests/[approvalId]/close`).
 * Enforces a mandatory non-empty `closeReason` for `REJECTED` and `ABANDONED`.
 */
export const closeApprovalRequestSchema = z
  .object({
    status: z.enum(["APPROVED", "REJECTED", "ABANDONED"]),
    closeReason: optionalTrimmedString(300, "Close reason"),
    insurerReference: optionalTrimmedString(100, "Insurer reference"),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      (data.status === "REJECTED" || data.status === "ABANDONED") &&
      (!data.closeReason || data.closeReason.trim().length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["closeReason"],
        message:
          "A close reason is required when marking an approval as rejected or abandoned.",
      });
    }
  });

export type CloseApprovalRequestInput = z.infer<typeof closeApprovalRequestSchema>;

/**
 * Strict input schema for logging or creating today's chase task on an approval
 * (`POST /api/approval-requests/[approvalId]/chase`).
 */
export const recordApprovalChaseSchema = z
  .object({
    channel: optionalTrimmedString(120, "Chase channel"),
    contactedPerson: optionalTrimmedString(120, "Contacted person"),
    insurerReference: optionalTrimmedString(100, "Insurer reference"),
    outcome: optionalTrimmedString(300, "Chase outcome"),
    nextChaseAt: optionalIsoDateTimeSchema,
    markCompleted: z.boolean().optional().default(true),
  })
  .strict();

export type RecordApprovalChaseInput = z.infer<typeof recordApprovalChaseSchema>;

export interface ApprovalChaseTaskDto {
  id: string;
  approvalRequestId: string;
  chaseDate: string;
  channel: string | null;
  contactedPerson: string | null;
  insurerReference: string | null;
  outcome: string | null;
  status: ChaseTaskStatus;
  assignedUserId: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalWaitMetrics {
  hoursWaiting: number;
  dueAt: string;
  isOverdue: boolean;
  overdueByHours: number;
}

export interface ApprovalRequestDto extends ApprovalWaitMetrics {
  id: string;
  patientId: string;
  patientName: string;
  patientPhoneE164: string | null;
  insurerId: string;
  insurerName: string;
  insurerContactChannel: string;
  insurerPortalUrl: string | null;
  serviceCode: string;
  requestedAt: string;
  promisedTurnaroundHours: number;
  insurerReference: string | null;
  status: ApprovalStatus;
  nextChaseAt: string | null;
  closedAt: string | null;
  closedByUserId: string | null;
  closeReason: string | null;
  chaseTaskCount: number;
  todayChaseTask: ApprovalChaseTaskDto | null;
  latestChaseTask: ApprovalChaseTaskDto | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRequestDetailDto extends ApprovalRequestDto {
  chaseTasks: ApprovalChaseTaskDto[];
}

export interface ApprovalPagination {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface ListApprovalRequestsResult {
  items: ApprovalRequestDto[];
  pagination: ApprovalPagination;
  serverNowUtc: string;
}

export interface DailyInsurerChaseSummary {
  insurerId: string;
  insurerName: string;
  contactChannel: string;
  portalUrl: string | null;
  defaultTurnaroundHours: number;
  overdueCount: number;
  openChaseTasksTodayCount: number;
  completedChaseTasksTodayCount: number;
  longestWaitHours: number;
}

export interface ChaseListResult {
  chaseDate: string;
  serverNowUtc: string;
  totalOverdueCount: number;
  dailySummaryByInsurer: DailyInsurerChaseSummary[];
  items: ApprovalRequestDto[];
  pagination: ApprovalPagination;
}

export interface RunDailyApprovalChaseJobResult {
  clinicsScanned: number;
  overdueCount: number;
  tasksCreated: number;
  notificationsCreated: number;
}

function formatDateOnlyUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Pure read-time calculation of waiting time and overdue status (FR-47, QA-70–73).
 * Never persisted in any database column.
 */
export function computeApprovalWaitMetrics(
  requestedAt: Date,
  promisedTurnaroundHours: number,
  status: ApprovalStatus,
  now: Date = nowUtc()
): ApprovalWaitMetrics {
  const elapsedMs = Math.max(0, now.getTime() - requestedAt.getTime());
  const dueAtMs = requestedAt.getTime() + promisedTurnaroundHours * MS_PER_HOUR;
  const isOpen = status === "REQUESTED" || status === "CHASING";
  const isOverdue = isOpen && now.getTime() > dueAtMs;
  const overdueByHours = isOverdue
    ? roundToTenth((now.getTime() - dueAtMs) / MS_PER_HOUR)
    : 0;

  return {
    hoursWaiting: roundToTenth(elapsedMs / MS_PER_HOUR),
    dueAt: toIsoUtc(new Date(dueAtMs)),
    isOverdue,
    overdueByHours,
  };
}

function serializeChaseTaskDto(row: {
  id: string;
  approvalRequestId: string;
  chaseDate: Date;
  channel: string | null;
  contactedPerson: string | null;
  insurerReference: string | null;
  outcome: string | null;
  status: ChaseTaskStatus;
  assignedUserId: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): ApprovalChaseTaskDto {
  return {
    id: row.id,
    approvalRequestId: row.approvalRequestId,
    chaseDate: formatDateOnlyUtc(row.chaseDate),
    channel: row.channel,
    contactedPerson: row.contactedPerson,
    insurerReference: row.insurerReference,
    outcome: row.outcome,
    status: row.status,
    assignedUserId: row.assignedUserId,
    completedAt: row.completedAt ? toIsoUtc(row.completedAt) : null,
    createdAt: toIsoUtc(row.createdAt),
    updatedAt: toIsoUtc(row.updatedAt),
  };
}

type ApprovalRowWithRelations = Prisma.ApprovalRequestGetPayload<{
  include: {
    patient: { select: { id: true; fullName: true; phoneE164: true } };
    insurer: {
      select: {
        id: true;
        name: true;
        contactChannel: true;
        portalUrl: true;
        defaultTurnaroundHours: true;
      };
    };
    chaseTasks: {
      orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }];
    };
  };
}>;

function serializeApprovalDto(
  row: ApprovalRowWithRelations,
  now: Date,
  todayChaseDateIso: string
): ApprovalRequestDto {
  const metrics = computeApprovalWaitMetrics(
    row.requestedAt,
    row.promisedTurnaroundHours,
    row.status,
    now
  );
  const serializedTasks = row.chaseTasks.map(serializeChaseTaskDto);
  const todayChaseTask =
    serializedTasks.find((task) => task.chaseDate === todayChaseDateIso) ?? null;

  return {
    id: row.id,
    patientId: row.patientId,
    patientName: row.patient.fullName,
    patientPhoneE164: row.patient.phoneE164,
    insurerId: row.insurerId,
    insurerName: row.insurer.name,
    insurerContactChannel: row.insurer.contactChannel,
    insurerPortalUrl: row.insurer.portalUrl,
    serviceCode: row.serviceCode,
    requestedAt: toIsoUtc(row.requestedAt),
    promisedTurnaroundHours: row.promisedTurnaroundHours,
    insurerReference: row.insurerReference,
    status: row.status,
    nextChaseAt: row.nextChaseAt ? toIsoUtc(row.nextChaseAt) : null,
    closedAt: row.closedAt ? toIsoUtc(row.closedAt) : null,
    closedByUserId: row.closedByUserId,
    closeReason: row.closeReason,
    ...metrics,
    chaseTaskCount: serializedTasks.length,
    todayChaseTask,
    latestChaseTask: serializedTasks[0] ?? null,
    createdAt: toIsoUtc(row.createdAt),
    updatedAt: toIsoUtc(row.updatedAt),
  };
}

/**
 * Lists clinic approval requests with read-time `hoursWaiting`, status/insurer/search
 * filtering, and pagination (`GET /api/approval-requests`).
 */
export async function listApprovalRequests(
  ctx: AuthContext,
  rawQuery: unknown,
  now: Date = nowUtc()
): Promise<ListApprovalRequestsResult> {
  const query = listApprovalRequestsQuerySchema.parse(rawQuery);
  const db = getTenantDb(ctx);
  const todayChaseDateIso = formatDateOnlyUtc(
    toClinicLocalDate(now, ctx.activeClinic.timezone)
  );

  const statusWhere: Prisma.ApprovalRequestWhereInput =
    query.status === "ALL"
      ? {}
      : query.status === "OPEN" || query.status === "OVERDUE"
        ? { status: { in: [...OPEN_APPROVAL_STATUSES] } }
        : query.status === "CLOSED"
          ? { status: { in: [...CLOSED_APPROVAL_STATUSES] } }
          : { status: query.status };

  const where: Prisma.ApprovalRequestWhereInput = {
    ...statusWhere,
    ...(query.insurerId ? { insurerId: query.insurerId } : {}),
    ...(query.q
      ? {
          OR: [
            { serviceCode: { contains: query.q, mode: "insensitive" } },
            { insurerReference: { contains: query.q, mode: "insensitive" } },
            { patient: { fullName: { contains: query.q, mode: "insensitive" } } },
            { insurer: { name: { contains: query.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  if (query.status === "OVERDUE") {
    const openRows = await db.approvalRequest.findMany({
      where,
      include: {
        patient: { select: { id: true, fullName: true, phoneE164: true } },
        insurer: {
          select: {
            id: true,
            name: true,
            contactChannel: true,
            portalUrl: true,
            defaultTurnaroundHours: true,
          },
        },
        chaseTasks: {
          orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }],
        },
      },
      // Oldest requestedAt = longest wait first.
      orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    });

    const overdueDtos = openRows
      .map((row) => serializeApprovalDto(row, now, todayChaseDateIso))
      .filter((dto) => dto.isOverdue);

    const start = (query.page - 1) * query.pageSize;
    const pagedItems = overdueDtos.slice(start, start + query.pageSize);

    return {
      items: pagedItems,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalCount: overdueDtos.length,
        totalPages: Math.max(1, Math.ceil(overdueDtos.length / query.pageSize)),
      },
      serverNowUtc: toIsoUtc(now),
    };
  }

  const [totalCount, rows] = await Promise.all([
    db.approvalRequest.count({ where }),
    db.approvalRequest.findMany({
      where,
      include: {
        patient: { select: { id: true, fullName: true, phoneE164: true } },
        insurer: {
          select: {
            id: true,
            name: true,
            contactChannel: true,
            portalUrl: true,
            defaultTurnaroundHours: true,
          },
        },
        chaseTasks: {
          orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }],
        },
      },
      orderBy:
        query.status === "OPEN" ||
        query.status === "REQUESTED" ||
        query.status === "CHASING"
          ? [{ requestedAt: "asc" }, { id: "asc" }]
          : [{ requestedAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  return {
    items: rows.map((row) => serializeApprovalDto(row, now, todayChaseDateIso)),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)),
    },
    serverNowUtc: toIsoUtc(now),
  };
}

/**
 * Fetches a single approval request with read-time wait metrics and full
 * chronological chase task history (`GET /api/approval-requests/[approvalId]`).
 */
export async function getApprovalRequestById(
  ctx: AuthContext,
  rawApprovalId: string,
  now: Date = nowUtc()
): Promise<ApprovalRequestDetailDto> {
  const approvalId = approvalIdSchema.parse(rawApprovalId);
  const db = getTenantDb(ctx);
  const todayChaseDateIso = formatDateOnlyUtc(
    toClinicLocalDate(now, ctx.activeClinic.timezone)
  );

  const row = await db.approvalRequest.findFirst({
    where: { id: approvalId },
    include: {
      patient: { select: { id: true, fullName: true, phoneE164: true } },
      insurer: {
        select: {
          id: true,
          name: true,
          contactChannel: true,
          portalUrl: true,
          defaultTurnaroundHours: true,
        },
      },
      chaseTasks: {
        orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }],
      },
    },
  });

  if (!row) {
    throw new NotFoundError("Approval request was not found.");
  }

  return {
    ...serializeApprovalDto(row, now, todayChaseDateIso),
    chaseTasks: row.chaseTasks.map(serializeChaseTaskDto),
  };
}

/**
 * Creates a new administrative insurance pre-approval request
 * (`POST /api/approval-requests`). Defaults `promisedTurnaroundHours` from the
 * clinic's insurer record when omitted. Never accepts clinical text or attachments.
 */
export async function createApprovalRequest(
  ctx: AuthContext,
  rawInput: unknown,
  now: Date = nowUtc()
): Promise<ApprovalRequestDetailDto> {
  const input = createApprovalRequestSchema.parse(rawInput);
  const db = getTenantDb(ctx);

  const insurer = await db.insurer.findFirst({
    where: { id: input.insurerId },
  });
  if (!insurer) {
    throw new NotFoundError("Insurer was not found.");
  }
  if (!insurer.active) {
    throw new ValidationError(
      "Cannot create an approval request for an inactive insurer."
    );
  }

  const requestedAt = input.requestedAt ? new Date(input.requestedAt) : now;
  const maxFutureToleranceMs = 5 * 60_000;
  if (requestedAt.getTime() > now.getTime() + maxFutureToleranceMs) {
    throw new ValidationError("Requested time cannot be in the future.");
  }

  const nextChaseAt = input.nextChaseAt ? new Date(input.nextChaseAt) : null;
  const promisedTurnaroundHours =
    input.promisedTurnaroundHours ?? insurer.defaultTurnaroundHours;

  const created = await db.$transaction(async (tx) => {
    let resolvedPatientId: string;

    if (input.patientId) {
      const existingPatient = await tx.patient.findFirst({
        where: { id: input.patientId, anonymizedAt: null },
        select: { id: true },
      });
      if (!existingPatient) {
        throw new NotFoundError("Patient was not found.");
      }
      resolvedPatientId = existingPatient.id;
    } else if (input.patient) {
      const phoneE164 = normalizePhoneE164(input.patient.phone, "EG");
      const existingByPhone = await tx.patient.findFirst({
        where: { phoneE164 },
        select: { id: true },
      });
      if (existingByPhone) {
        resolvedPatientId = existingByPhone.id;
      } else {
        const newPatient = await tx.patient.create({
          data: {
            clinicId: ctx.clinicId,
            fullName: input.patient.fullName,
            phoneE164,
            preferredLocale: ctx.activeClinic.defaultLocale,
          },
          select: { id: true },
        });
        resolvedPatientId = newPatient.id;
      }
    } else {
      throw new ValidationError("Patient is required.");
    }

    const approval = await tx.approvalRequest.create({
      data: {
        clinicId: ctx.clinicId,
        patientId: resolvedPatientId,
        insurerId: insurer.id,
        serviceCode: input.serviceCode,
        requestedAt,
        promisedTurnaroundHours,
        insurerReference: input.insurerReference ?? null,
        status: "REQUESTED",
        nextChaseAt,
      },
      include: {
        patient: { select: { id: true, fullName: true, phoneE164: true } },
        insurer: {
          select: {
            id: true,
            name: true,
            contactChannel: true,
            portalUrl: true,
            defaultTurnaroundHours: true,
          },
        },
        chaseTasks: {
          orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }],
        },
      },
    });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "approval.created",
        entityType: "approval_request",
        entityId: approval.id,
        metadata: {
          insurerId: insurer.id,
          promisedTurnaroundHours,
          hasReference: approval.insurerReference !== null,
        },
      },
    });

    return approval;
  });

  const todayChaseDateIso = formatDateOnlyUtc(
    toClinicLocalDate(now, ctx.activeClinic.timezone)
  );
  return {
    ...serializeApprovalDto(created, now, todayChaseDateIso),
    chaseTasks: created.chaseTasks.map(serializeChaseTaskDto),
  };
}

/**
 * Updates operational metadata on an open approval request
 * (`PATCH /api/approval-requests/[approvalId]`). Refuses edits on closed approvals.
 */
export async function updateApprovalRequest(
  ctx: AuthContext,
  rawApprovalId: string,
  rawInput: unknown,
  now: Date = nowUtc()
): Promise<ApprovalRequestDetailDto> {
  const approvalId = approvalIdSchema.parse(rawApprovalId);
  const input = updateApprovalRequestSchema.parse(rawInput);
  const db = getTenantDb(ctx);

  const existing = await db.approvalRequest.findFirst({
    where: { id: approvalId },
  });
  if (!existing) {
    throw new NotFoundError("Approval request was not found.");
  }
  if (!OPEN_APPROVAL_STATUSES.includes(existing.status)) {
    throw new ConflictError(
      "Closed approval requests cannot be modified.",
      "APPROVAL_ALREADY_CLOSED"
    );
  }

  const nextChaseAt =
    input.nextChaseAt === undefined
      ? undefined
      : input.nextChaseAt === null
        ? null
        : new Date(input.nextChaseAt);

  const updated = await db.$transaction(async (tx) => {
    const approval = await tx.approvalRequest.update({
      where: {
        clinicId_id: {
          clinicId: ctx.clinicId,
          id: approvalId,
        },
      },
      data: {
        ...(input.serviceCode !== undefined ? { serviceCode: input.serviceCode } : {}),
        ...(input.promisedTurnaroundHours !== undefined
          ? { promisedTurnaroundHours: input.promisedTurnaroundHours }
          : {}),
        ...(input.insurerReference !== undefined
          ? { insurerReference: input.insurerReference }
          : {}),
        ...(nextChaseAt !== undefined ? { nextChaseAt } : {}),
      },
      include: {
        patient: { select: { id: true, fullName: true, phoneE164: true } },
        insurer: {
          select: {
            id: true,
            name: true,
            contactChannel: true,
            portalUrl: true,
            defaultTurnaroundHours: true,
          },
        },
        chaseTasks: {
          orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }],
        },
      },
    });

    const updatedFields = Object.keys(input).filter(
      (key) => input[key as keyof UpdateApprovalRequestInput] !== undefined
    );

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "approval.updated",
        entityType: "approval_request",
        entityId: approval.id,
        metadata: {
          updatedFields,
          promisedTurnaroundHours: approval.promisedTurnaroundHours,
        },
      },
    });

    return approval;
  });

  const todayChaseDateIso = formatDateOnlyUtc(
    toClinicLocalDate(now, ctx.activeClinic.timezone)
  );
  return {
    ...serializeApprovalDto(updated, now, todayChaseDateIso),
    chaseTasks: updated.chaseTasks.map(serializeChaseTaskDto),
  };
}

/**
 * Closes an approval request as `APPROVED`, `REJECTED`, or `ABANDONED`
 * (`PATCH /api/approval-requests/[approvalId]/close`).
 * Requires a non-empty `closeReason` for `REJECTED` and `ABANDONED` (FR-50, QA-75).
 */
export async function closeApprovalRequest(
  ctx: AuthContext,
  rawApprovalId: string,
  rawInput: unknown,
  now: Date = nowUtc()
): Promise<ApprovalRequestDetailDto> {
  const approvalId = approvalIdSchema.parse(rawApprovalId);
  const input = closeApprovalRequestSchema.parse(rawInput);
  const db = getTenantDb(ctx);

  const existing = await db.approvalRequest.findFirst({
    where: { id: approvalId },
  });
  if (!existing) {
    throw new NotFoundError("Approval request was not found.");
  }
  if (!OPEN_APPROVAL_STATUSES.includes(existing.status)) {
    throw new ConflictError(
      "This approval request is already closed.",
      "APPROVAL_ALREADY_CLOSED"
    );
  }

  const updated = await db.$transaction(async (tx) => {
    const approval = await tx.approvalRequest.update({
      where: {
        clinicId_id: {
          clinicId: ctx.clinicId,
          id: approvalId,
        },
      },
      data: {
        status: input.status,
        closedAt: now,
        closedByUserId: ctx.userId,
        closeReason: input.closeReason ?? null,
        nextChaseAt: null,
        ...(input.insurerReference !== undefined
          ? { insurerReference: input.insurerReference }
          : {}),
      },
      include: {
        patient: { select: { id: true, fullName: true, phoneE164: true } },
        insurer: {
          select: {
            id: true,
            name: true,
            contactChannel: true,
            portalUrl: true,
            defaultTurnaroundHours: true,
          },
        },
        chaseTasks: {
          orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }],
        },
      },
    });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "approval.closed",
        entityType: "approval_request",
        entityId: approval.id,
        metadata: {
          previousStatus: existing.status,
          nextStatus: input.status,
          hasCloseReason: approval.closeReason !== null,
        },
      },
    });

    return approval;
  });

  const todayChaseDateIso = formatDateOnlyUtc(
    toClinicLocalDate(now, ctx.activeClinic.timezone)
  );
  return {
    ...serializeApprovalDto(updated, now, todayChaseDateIso),
    chaseTasks: updated.chaseTasks.map(serializeChaseTaskDto),
  };
}

/**
 * Records or updates today's chase task for an open approval request
 * (`POST /api/approval-requests/[approvalId]/chase`).
 * Enforces at most one chase task per approval per clinic local day (FR-49, QA-74).
 */
export async function recordApprovalChase(
  ctx: AuthContext,
  rawApprovalId: string,
  rawInput: unknown,
  now: Date = nowUtc()
): Promise<{
  approval: ApprovalRequestDetailDto;
  chaseTask: ApprovalChaseTaskDto;
  created: boolean;
}> {
  const approvalId = approvalIdSchema.parse(rawApprovalId);
  const input = recordApprovalChaseSchema.parse(rawInput);
  const db = getTenantDb(ctx);

  const existing = await db.approvalRequest.findFirst({
    where: { id: approvalId },
    include: {
      insurer: { select: { contactChannel: true } },
    },
  });
  if (!existing) {
    throw new NotFoundError("Approval request was not found.");
  }
  if (!OPEN_APPROVAL_STATUSES.includes(existing.status)) {
    throw new ConflictError(
      "Cannot chase a closed approval request.",
      "APPROVAL_ALREADY_CLOSED"
    );
  }

  const chaseDate = toClinicLocalDate(now, ctx.activeClinic.timezone);
  const chaseDateIso = formatDateOnlyUtc(chaseDate);
  const nextChaseAt =
    input.nextChaseAt === undefined
      ? undefined
      : input.nextChaseAt === null
        ? null
        : new Date(input.nextChaseAt);

  const result = await db.$transaction(async (tx) => {
    const existingTask = await tx.approvalChaseTask.findFirst({
      where: {
        approvalRequestId: approvalId,
        chaseDate,
      },
    });

    const nextTaskStatus: ChaseTaskStatus = input.markCompleted ? "COMPLETED" : "OPEN";
    const resolvedChannel =
      input.channel !== undefined
        ? input.channel
        : (existingTask?.channel ?? existing.insurer.contactChannel);
    const resolvedReference =
      input.insurerReference !== undefined
        ? input.insurerReference
        : (existingTask?.insurerReference ?? existing.insurerReference);

    let savedTask;
    let created: boolean;

    if (existingTask) {
      created = false;
      savedTask = await tx.approvalChaseTask.update({
        where: {
          clinicId_approvalRequestId_chaseDate: {
            clinicId: ctx.clinicId,
            approvalRequestId: approvalId,
            chaseDate,
          },
        },
        data: {
          channel: resolvedChannel,
          ...(input.contactedPerson !== undefined
            ? { contactedPerson: input.contactedPerson }
            : {}),
          insurerReference: resolvedReference,
          ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
          status: nextTaskStatus,
          assignedUserId: ctx.userId,
          completedAt: input.markCompleted ? now : null,
        },
      });
    } else {
      created = true;
      savedTask = await tx.approvalChaseTask.create({
        data: {
          clinicId: ctx.clinicId,
          approvalRequestId: approvalId,
          chaseDate,
          channel: resolvedChannel,
          contactedPerson: input.contactedPerson ?? null,
          insurerReference: resolvedReference,
          outcome: input.outcome ?? null,
          status: nextTaskStatus,
          assignedUserId: ctx.userId,
          completedAt: input.markCompleted ? now : null,
        },
      });
    }

    const updatedApproval = await tx.approvalRequest.update({
      where: {
        clinicId_id: {
          clinicId: ctx.clinicId,
          id: approvalId,
        },
      },
      data: {
        status: "CHASING",
        ...(input.insurerReference !== undefined
          ? { insurerReference: input.insurerReference }
          : {}),
        ...(nextChaseAt !== undefined ? { nextChaseAt } : {}),
      },
      include: {
        patient: { select: { id: true, fullName: true, phoneE164: true } },
        insurer: {
          select: {
            id: true,
            name: true,
            contactChannel: true,
            portalUrl: true,
            defaultTurnaroundHours: true,
          },
        },
        chaseTasks: {
          orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }],
        },
      },
    });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "approval.chased",
        entityType: "approval_request",
        entityId: approvalId,
        metadata: {
          chaseTaskId: savedTask.id,
          chaseDate: chaseDateIso,
          taskCreated: created,
          taskStatus: savedTask.status,
        },
      },
    });

    return { updatedApproval, savedTask, created };
  });

  return {
    approval: {
      ...serializeApprovalDto(result.updatedApproval, now, chaseDateIso),
      chaseTasks: result.updatedApproval.chaseTasks.map(serializeChaseTaskDto),
    },
    chaseTask: serializeChaseTaskDto(result.savedTask),
    created: result.created,
  };
}

/**
 * Computes the live overdue chase list sorted by longest wait first (`requestedAt ASC`)
 * alongside the reconciled daily summary grouped by insurer at the exact same `now`
 * timestamp (`GET /api/approval-requests/chase-list`).
 */
export async function getChaseListAndSummary(
  ctx: AuthContext,
  rawQuery: unknown,
  now: Date = nowUtc()
): Promise<ChaseListResult> {
  const query = listChaseListQuerySchema.parse(rawQuery);
  const db = getTenantDb(ctx);
  const todayChaseDateIso = formatDateOnlyUtc(
    toClinicLocalDate(now, ctx.activeClinic.timezone)
  );

  // Fetch all open approvals once at the same `now` snapshot so the grouped
  // insurer summary always reconciles 1:1 with the live chase list (FR-51).
  const openRows = await db.approvalRequest.findMany({
    where: {
      status: { in: [...OPEN_APPROVAL_STATUSES] },
    },
    include: {
      patient: { select: { id: true, fullName: true, phoneE164: true } },
      insurer: {
        select: {
          id: true,
          name: true,
          contactChannel: true,
          portalUrl: true,
          defaultTurnaroundHours: true,
        },
      },
      chaseTasks: {
        orderBy: [{ chaseDate: "desc" }, { createdAt: "desc" }],
      },
    },
    // Longest wait first: earliest requestedAt has the largest (now - requestedAt).
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
  });

  const allOverdue = openRows
    .map((row) => ({
      row,
      dto: serializeApprovalDto(row, now, todayChaseDateIso),
    }))
    .filter(({ dto }) => dto.isOverdue);

  // Build daily summary grouped by insurer from the full overdue set.
  const summaryByInsurer = new Map<string, DailyInsurerChaseSummary>();
  for (const { row, dto } of allOverdue) {
    const existing = summaryByInsurer.get(dto.insurerId);
    const hasOpenTaskToday = dto.todayChaseTask?.status === "OPEN";
    const hasCompletedTaskToday = dto.todayChaseTask?.status === "COMPLETED";

    if (existing) {
      existing.overdueCount += 1;
      if (hasOpenTaskToday) existing.openChaseTasksTodayCount += 1;
      if (hasCompletedTaskToday) existing.completedChaseTasksTodayCount += 1;
      if (dto.hoursWaiting > existing.longestWaitHours) {
        existing.longestWaitHours = dto.hoursWaiting;
      }
    } else {
      summaryByInsurer.set(dto.insurerId, {
        insurerId: dto.insurerId,
        insurerName: dto.insurerName,
        contactChannel: dto.insurerContactChannel,
        portalUrl: dto.insurerPortalUrl,
        defaultTurnaroundHours: row.insurer.defaultTurnaroundHours,
        overdueCount: 1,
        openChaseTasksTodayCount: hasOpenTaskToday ? 1 : 0,
        completedChaseTasksTodayCount: hasCompletedTaskToday ? 1 : 0,
        longestWaitHours: dto.hoursWaiting,
      });
    }
  }

  const dailySummaryByInsurer = Array.from(summaryByInsurer.values()).sort((a, b) => {
    if (b.overdueCount !== a.overdueCount) return b.overdueCount - a.overdueCount;
    if (b.longestWaitHours !== a.longestWaitHours) {
      return b.longestWaitHours - a.longestWaitHours;
    }
    return a.insurerName.localeCompare(b.insurerName);
  });

  const filteredOverdue = query.insurerId
    ? allOverdue
        .filter(({ dto }) => dto.insurerId === query.insurerId)
        .map(({ dto }) => dto)
    : allOverdue.map(({ dto }) => dto);

  const start = (query.page - 1) * query.pageSize;
  const pagedItems = filteredOverdue.slice(start, start + query.pageSize);

  return {
    chaseDate: todayChaseDateIso,
    serverNowUtc: toIsoUtc(now),
    totalOverdueCount: allOverdue.length,
    dailySummaryByInsurer,
    items: pagedItems,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalCount: filteredOverdue.length,
      totalPages: Math.max(1, Math.ceil(filteredOverdue.length / query.pageSize)),
    },
  };
}

/**
 * Generates today's idempotent chase tasks for all overdue open approvals in a
 * single clinic (at most one `ApprovalChaseTask` per approval per day).
 * Safe to invoke repeatedly in the same day from the daily cron or staff action.
 */
export async function generateDailyChaseTasksForClinic(
  clinicId: string,
  clinicTimezone: string,
  options?: {
    now?: Date;
    actorUserId?: string | null;
    actorSource?: "JOB" | "MANUAL";
  }
): Promise<{
  chaseDate: string;
  overdueCount: number;
  tasksCreated: number;
  notificationsCreated: number;
}> {
  const now = options?.now ?? nowUtc();
  const actorSource = options?.actorSource ?? "JOB";
  const actorUserId = options?.actorUserId ?? null;
  const db = getSystemDb();
  const chaseDate = toClinicLocalDate(now, clinicTimezone);
  const chaseDateIso = formatDateOnlyUtc(chaseDate);

  const openApprovals = await db.approvalRequest.findMany({
    where: {
      clinicId,
      status: { in: [...OPEN_APPROVAL_STATUSES] },
    },
    include: {
      insurer: {
        select: {
          id: true,
          name: true,
          contactChannel: true,
        },
      },
    },
  });

  const overdueApprovals = openApprovals.filter((row) => {
    const metrics = computeApprovalWaitMetrics(
      row.requestedAt,
      row.promisedTurnaroundHours,
      row.status,
      now
    );
    return metrics.isOverdue;
  });

  if (overdueApprovals.length === 0) {
    return {
      chaseDate: chaseDateIso,
      overdueCount: 0,
      tasksCreated: 0,
      notificationsCreated: 0,
    };
  }

  // Unique constraint on (clinic_id, approval_request_id, chase_date) guarantees
  // running this job twice in one day creates at most one chase task per approval.
  const createTasksResult = await db.approvalChaseTask.createMany({
    data: overdueApprovals.map((approval) => ({
      clinicId,
      approvalRequestId: approval.id,
      chaseDate,
      channel: approval.insurer.contactChannel,
      insurerReference: approval.insurerReference,
      status: "OPEN",
    })),
    skipDuplicates: true,
  });

  const requestedIdsToAdvance = overdueApprovals
    .filter((approval) => approval.status === "REQUESTED")
    .map((approval) => approval.id);

  if (requestedIdsToAdvance.length > 0) {
    await db.approvalRequest.updateMany({
      where: {
        clinicId,
        id: { in: requestedIdsToAdvance },
        status: "REQUESTED",
      },
      data: {
        status: "CHASING",
      },
    });
  }

  // Notify eligible clinic staff once per day with a grouped overdue summary.
  const memberships = await db.clinicMembership.findMany({
    where: {
      clinicId,
      active: true,
      user: { status: "ACTIVE" },
    },
    select: {
      userId: true,
      role: true,
      permissions: true,
    },
  });

  const recipients = memberships.filter((membership) => {
    const perms = resolveEffectivePermissions(membership.role, membership.permissions);
    return perms.has("approvals.chase") || perms.has("approvals.read");
  });

  const insurerIds = new Set(overdueApprovals.map((row) => row.insurerId));
  let notificationsCreated = 0;

  if (recipients.length > 0) {
    const notificationResult = await db.notification.createMany({
      data: recipients.map((recipient) => ({
        clinicId,
        recipientUserId: recipient.userId,
        type: "APPROVAL_OVERDUE",
        title: `Overdue insurance approvals: ${overdueApprovals.length}`,
        payload: {
          chaseDate: chaseDateIso,
          overdueCount: overdueApprovals.length,
          insurerCount: insurerIds.size,
        },
        relatedEntityType: "clinic",
        relatedEntityId: clinicId,
        dedupeKey: `approval_overdue_daily:${chaseDateIso}:${recipient.userId}`,
        status: "OPEN",
      })),
      skipDuplicates: true,
    });
    notificationsCreated = notificationResult.count;
  }

  await db.auditLog.create({
    data: {
      clinicId,
      actorUserId,
      actorSource,
      action: "approval.chase_job.completed",
      entityType: "clinic",
      entityId: clinicId,
      metadata: {
        chaseDate: chaseDateIso,
        overdueCount: overdueApprovals.length,
        tasksCreated: createTasksResult.count,
        notificationsCreated,
      },
    },
  });

  return {
    chaseDate: chaseDateIso,
    overdueCount: overdueApprovals.length,
    tasksCreated: createTasksResult.count,
    notificationsCreated,
  };
}

/**
 * Daily scheduled job scanning all non-demo clinics to generate at most one
 * chase task per overdue approval per day and one daily overdue notification
 * per eligible staff member.
 */
export async function runDailyApprovalChaseJob(
  now: Date = nowUtc()
): Promise<RunDailyApprovalChaseJobResult> {
  const db = getSystemDb();
  const clinics = await db.clinic.findMany({
    where: { isDemo: false },
    select: { id: true, timezone: true },
  });

  let overdueCount = 0;
  let tasksCreated = 0;
  let notificationsCreated = 0;

  for (const clinic of clinics) {
    const result = await generateDailyChaseTasksForClinic(clinic.id, clinic.timezone, {
      now,
      actorUserId: null,
      actorSource: "JOB",
    });
    overdueCount += result.overdueCount;
    tasksCreated += result.tasksCreated;
    notificationsCreated += result.notificationsCreated;
  }

  logger.info(
    {
      clinicsScanned: clinics.length,
      overdueCount,
      tasksCreated,
      notificationsCreated,
    },
    "Daily approval chase job completed"
  );

  return {
    clinicsScanned: clinics.length,
    overdueCount,
    tasksCreated,
    notificationsCreated,
  };
}
