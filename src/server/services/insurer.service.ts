import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "@/server/auth/session";
import { getTenantDb } from "@/server/db/tenant";
import { ConflictError, NotFoundError } from "@/server/lib/errors";
import { toIsoUtc } from "@/server/lib/time";

/**
 * Validated UUID schema for insurer route parameters.
 */
export const insurerIdSchema = z.string().uuid("Invalid insurer ID.");

/**
 * Query parameters for `GET /api/insurers`.
 */
export const listInsurersQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  includeInactive: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => value === true || value === "true"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ListInsurersQuery = z.infer<typeof listInsurersQuerySchema>;

const optionalPortalUrlSchema = z
  .string()
  .trim()
  .max(500, "Portal URL must be 500 characters or fewer.")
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
      try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    },
    { message: "Portal URL must be a valid http or https URL." }
  );

/**
 * Input schema for creating a clinic insurer (`POST /api/insurers`).
 */
export const createInsurerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Insurer name is required.")
      .max(120, "Insurer name must be 120 characters or fewer."),
    contactChannel: z
      .string()
      .trim()
      .min(1, "Contact channel is required.")
      .max(200, "Contact channel must be 200 characters or fewer."),
    portalUrl: optionalPortalUrlSchema,
    defaultTurnaroundHours: z.coerce
      .number()
      .int("Turnaround hours must be a whole number.")
      .min(1, "Turnaround hours must be at least 1.")
      .max(720, "Turnaround hours must be 720 or fewer."),
    active: z.boolean().optional().default(true),
  })
  .strict();

export type CreateInsurerInput = z.infer<typeof createInsurerSchema>;

/**
 * Input schema for updating a clinic insurer (`PATCH /api/insurers/[insurerId]`).
 */
export const updateInsurerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Insurer name is required.")
      .max(120, "Insurer name must be 120 characters or fewer.")
      .optional(),
    contactChannel: z
      .string()
      .trim()
      .min(1, "Contact channel is required.")
      .max(200, "Contact channel must be 200 characters or fewer.")
      .optional(),
    portalUrl: optionalPortalUrlSchema,
    defaultTurnaroundHours: z.coerce
      .number()
      .int("Turnaround hours must be a whole number.")
      .min(1, "Turnaround hours must be at least 1.")
      .max(720, "Turnaround hours must be 720 or fewer.")
      .optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.contactChannel !== undefined ||
      data.portalUrl !== undefined ||
      data.defaultTurnaroundHours !== undefined ||
      data.active !== undefined,
    { message: "At least one insurer field must be provided." }
  );

export type UpdateInsurerInput = z.infer<typeof updateInsurerSchema>;

export interface InsurerDto {
  id: string;
  name: string;
  contactChannel: string;
  portalUrl: string | null;
  defaultTurnaroundHours: number;
  active: boolean;
  openApprovalCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface InsurerPagination {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface ListInsurersResult {
  items: InsurerDto[];
  pagination: InsurerPagination;
}

function serializeInsurerDto(
  row: {
    id: string;
    name: string;
    contactChannel: string;
    portalUrl: string | null;
    defaultTurnaroundHours: number;
    active: boolean;
    createdAt: Date;
    updatedAt: Date;
  },
  openApprovalCount: number
): InsurerDto {
  return {
    id: row.id,
    name: row.name,
    contactChannel: row.contactChannel,
    portalUrl: row.portalUrl,
    defaultTurnaroundHours: row.defaultTurnaroundHours,
    active: row.active,
    openApprovalCount,
    createdAt: toIsoUtc(row.createdAt),
    updatedAt: toIsoUtc(row.updatedAt),
  };
}

function rethrowIfDuplicateInsurerName(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throw new ConflictError(
      "An active insurer with this name already exists in this clinic.",
      "INSURER_NAME_CONFLICT"
    );
  }
  throw error;
}

async function loadOpenApprovalCounts(
  ctx: AuthContext,
  insurerIds: string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (insurerIds.length === 0) return counts;

  const db = getTenantDb(ctx);
  const grouped = await db.approvalRequest.groupBy({
    by: ["insurerId"],
    where: {
      insurerId: { in: insurerIds },
      status: { in: ["REQUESTED", "CHASING"] },
    },
    _count: { _all: true },
  });

  for (const row of grouped) {
    counts.set(row.insurerId, row._count._all);
  }

  return counts;
}

/**
 * Lists clinic insurers with search, active toggle, open approval counts,
 * and pagination (`GET /api/insurers`).
 */
export async function listInsurers(
  ctx: AuthContext,
  rawQuery: unknown
): Promise<ListInsurersResult> {
  const query = listInsurersQuerySchema.parse(rawQuery);
  const db = getTenantDb(ctx);

  const where: Prisma.InsurerWhereInput = {
    ...(query.includeInactive ? {} : { active: true }),
    ...(query.q
      ? {
          OR: [
            { name: { contains: query.q, mode: "insensitive" } },
            { contactChannel: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [totalCount, rows] = await Promise.all([
    db.insurer.count({ where }),
    db.insurer.findMany({
      where,
      orderBy: [{ active: "desc" }, { name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  const openCounts = await loadOpenApprovalCounts(
    ctx,
    rows.map((row) => row.id)
  );

  return {
    items: rows.map((row) => serializeInsurerDto(row, openCounts.get(row.id) ?? 0)),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)),
    },
  };
}

/**
 * Fetches a single clinic insurer (`GET /api/insurers/[insurerId]`).
 */
export async function getInsurerById(
  ctx: AuthContext,
  rawInsurerId: string
): Promise<InsurerDto> {
  const insurerId = insurerIdSchema.parse(rawInsurerId);
  const db = getTenantDb(ctx);

  const insurer = await db.insurer.findFirst({
    where: { id: insurerId },
  });
  if (!insurer) {
    throw new NotFoundError("Insurer was not found.");
  }

  const openCounts = await loadOpenApprovalCounts(ctx, [insurer.id]);
  return serializeInsurerDto(insurer, openCounts.get(insurer.id) ?? 0);
}

/**
 * Creates a clinic insurer (`POST /api/insurers`). Enforces active name
 * uniqueness within the clinic and logs non-PII operational metadata.
 */
export async function createInsurer(
  ctx: AuthContext,
  rawInput: unknown
): Promise<InsurerDto> {
  const input = createInsurerSchema.parse(rawInput);
  const db = getTenantDb(ctx);

  if (input.active) {
    const existingActive = await db.insurer.findFirst({
      where: {
        name: input.name,
        active: true,
      },
      select: { id: true },
    });
    if (existingActive) {
      throw new ConflictError(
        "An active insurer with this name already exists in this clinic.",
        "INSURER_NAME_CONFLICT"
      );
    }
  }

  try {
    const created = await db.$transaction(async (tx) => {
      const insurer = await tx.insurer.create({
        data: {
          clinicId: ctx.clinicId,
          name: input.name,
          contactChannel: input.contactChannel,
          portalUrl: input.portalUrl ?? null,
          defaultTurnaroundHours: input.defaultTurnaroundHours,
          active: input.active,
        },
      });

      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "insurer.created",
          entityType: "insurer",
          entityId: insurer.id,
          metadata: {
            defaultTurnaroundHours: insurer.defaultTurnaroundHours,
            active: insurer.active,
            hasPortalUrl: insurer.portalUrl !== null,
          },
        },
      });

      return insurer;
    });

    return serializeInsurerDto(created, 0);
  } catch (error) {
    rethrowIfDuplicateInsurerName(error);
  }
}

/**
 * Updates a clinic insurer (`PATCH /api/insurers/[insurerId]`).
 */
export async function updateInsurer(
  ctx: AuthContext,
  rawInsurerId: string,
  rawInput: unknown
): Promise<InsurerDto> {
  const insurerId = insurerIdSchema.parse(rawInsurerId);
  const input = updateInsurerSchema.parse(rawInput);
  const db = getTenantDb(ctx);

  const existing = await db.insurer.findFirst({
    where: { id: insurerId },
  });
  if (!existing) {
    throw new NotFoundError("Insurer was not found.");
  }

  const nextName = input.name ?? existing.name;
  const nextActive = input.active ?? existing.active;

  if (nextActive && (nextName !== existing.name || !existing.active)) {
    const conflict = await db.insurer.findFirst({
      where: {
        name: nextName,
        active: true,
        id: { not: existing.id },
      },
      select: { id: true },
    });
    if (conflict) {
      throw new ConflictError(
        "An active insurer with this name already exists in this clinic.",
        "INSURER_NAME_CONFLICT"
      );
    }
  }

  try {
    const updated = await db.$transaction(async (tx) => {
      const insurer = await tx.insurer.update({
        where: {
          clinicId_id: {
            clinicId: ctx.clinicId,
            id: insurerId,
          },
        },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.contactChannel !== undefined
            ? { contactChannel: input.contactChannel }
            : {}),
          ...(input.portalUrl !== undefined ? { portalUrl: input.portalUrl } : {}),
          ...(input.defaultTurnaroundHours !== undefined
            ? { defaultTurnaroundHours: input.defaultTurnaroundHours }
            : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
      });

      const updatedFields = Object.keys(input).filter(
        (key) => input[key as keyof UpdateInsurerInput] !== undefined
      );

      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "insurer.updated",
          entityType: "insurer",
          entityId: insurer.id,
          metadata: {
            updatedFields,
            defaultTurnaroundHours: insurer.defaultTurnaroundHours,
            active: insurer.active,
            hasPortalUrl: insurer.portalUrl !== null,
          },
        },
      });

      return insurer;
    });

    const openCounts = await loadOpenApprovalCounts(ctx, [updated.id]);
    return serializeInsurerDto(updated, openCounts.get(updated.id) ?? 0);
  } catch (error) {
    rethrowIfDuplicateInsurerName(error);
  }
}
