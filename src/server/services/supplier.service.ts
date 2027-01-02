import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "@/server/auth/session";
import { getTenantDb } from "@/server/db/tenant";
import { ConflictError, NotFoundError } from "@/server/lib/errors";
import { normalizePhoneE164 } from "@/server/lib/phone";
import { nowUtc, toIsoUtc } from "@/server/lib/time";

/**
 * Validated UUID schema for supplier route parameters.
 */
export const supplierIdSchema = z.string().uuid("Invalid supplier ID.");

/**
 * Query parameters for `GET /api/suppliers`.
 */
export const listSuppliersQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  includeArchived: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => value === true || value === "true"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ListSuppliersQuery = z.infer<typeof listSuppliersQuerySchema>;

const optionalPhoneSchema = z
  .string()
  .trim()
  .max(40, "Phone number is too long.")
  .nullable()
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null || value.length === 0) return null;
    return value;
  });

const optionalNotesSchema = z
  .string()
  .trim()
  .max(500, "Notes must be 500 characters or fewer.")
  .nullable()
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null || value.length === 0) return null;
    return value;
  });

/**
 * Input schema for creating a clinic supplier (`POST /api/suppliers`).
 */
export const createSupplierSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Supplier name is required.")
    .max(120, "Supplier name must be 120 characters or fewer."),
  phone: optionalPhoneSchema,
  notes: optionalNotesSchema,
});

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;

/**
 * Input schema for updating a clinic supplier (`PATCH /api/suppliers/[supplierId]`).
 */
export const updateSupplierSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Supplier name is required.")
      .max(120, "Supplier name must be 120 characters or fewer.")
      .optional(),
    phone: optionalPhoneSchema,
    notes: optionalNotesSchema,
  })
  .refine(
    (data) =>
      data.name !== undefined || data.phone !== undefined || data.notes !== undefined,
    { message: "At least one supplier field must be provided." }
  );

export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;

export interface SupplierDto {
  id: string;
  name: string;
  phoneE164: string | null;
  notes: string | null;
  hasHistory: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierPagination {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface ListSuppliersResult {
  items: SupplierDto[];
  pagination: SupplierPagination;
}

function serializeSupplierDto(
  row: {
    id: string;
    name: string;
    phoneE164: string | null;
    notes: string | null;
    archivedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  },
  hasHistory: boolean
): SupplierDto {
  return {
    id: row.id,
    name: row.name,
    phoneE164: row.phoneE164,
    notes: row.notes,
    hasHistory,
    archivedAt: row.archivedAt ? toIsoUtc(row.archivedAt) : null,
    createdAt: toIsoUtc(row.createdAt),
    updatedAt: toIsoUtc(row.updatedAt),
  };
}

function rethrowIfDuplicateSupplierName(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throw new ConflictError(
      "An active supplier with this name already exists in this clinic.",
      "SUPPLIER_NAME_CONFLICT"
    );
  }
  throw error;
}

async function loadSupplierHistoryMap(
  ctx: AuthContext,
  supplierIds: string[]
): Promise<Map<string, boolean>> {
  const hasHistoryMap = new Map<string, boolean>();
  if (supplierIds.length === 0) return hasHistoryMap;

  const db = getTenantDb(ctx);
  const observations = await db.materialPriceObservation.groupBy({
    by: ["supplierId"],
    where: { supplierId: { in: supplierIds } },
    _count: { _all: true },
  });

  for (const row of observations) {
    if (row._count._all > 0) {
      hasHistoryMap.set(row.supplierId, true);
    }
  }

  return hasHistoryMap;
}

/**
 * Lists clinic suppliers with search, archive toggle, and pagination
 * (`GET /api/suppliers`).
 */
export async function listSuppliers(
  ctx: AuthContext,
  rawQuery: unknown
): Promise<ListSuppliersResult> {
  const query = listSuppliersQuerySchema.parse(rawQuery);
  const db = getTenantDb(ctx);

  const where: Prisma.SupplierWhereInput = {
    ...(query.includeArchived ? {} : { archivedAt: null }),
    ...(query.q
      ? {
          name: { contains: query.q, mode: "insensitive" },
        }
      : {}),
  };

  const [totalCount, rows] = await Promise.all([
    db.supplier.count({ where }),
    db.supplier.findMany({
      where,
      orderBy: [{ archivedAt: "asc" }, { name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  const hasHistoryMap = await loadSupplierHistoryMap(
    ctx,
    rows.map((row) => row.id)
  );

  return {
    items: rows.map((row) =>
      serializeSupplierDto(row, hasHistoryMap.get(row.id) ?? false)
    ),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)),
    },
  };
}

/**
 * Fetches a single clinic supplier (`GET /api/suppliers/[supplierId]`).
 */
export async function getSupplierById(
  ctx: AuthContext,
  rawSupplierId: string
): Promise<SupplierDto> {
  const supplierId = supplierIdSchema.parse(rawSupplierId);
  const db = getTenantDb(ctx);

  const supplier = await db.supplier.findFirst({
    where: { id: supplierId },
  });
  if (!supplier) {
    throw new NotFoundError("Supplier was not found.");
  }

  const hasHistoryMap = await loadSupplierHistoryMap(ctx, [supplier.id]);
  return serializeSupplierDto(supplier, hasHistoryMap.get(supplier.id) ?? false);
}

/**
 * Creates a clinic supplier (`POST /api/suppliers`). Normalizes optional
 * phone numbers to E.164 and never writes supplier name, phone, or notes to
 * audit log metadata.
 */
export async function createSupplier(
  ctx: AuthContext,
  rawInput: unknown
): Promise<SupplierDto> {
  const input = createSupplierSchema.parse(rawInput);
  const phoneE164 =
    input.phone !== undefined && input.phone !== null
      ? normalizePhoneE164(input.phone, "EG")
      : null;

  const db = getTenantDb(ctx);
  const existingActive = await db.supplier.findFirst({
    where: {
      name: input.name,
      archivedAt: null,
    },
    select: { id: true },
  });
  if (existingActive) {
    throw new ConflictError(
      "An active supplier with this name already exists in this clinic.",
      "SUPPLIER_NAME_CONFLICT"
    );
  }

  try {
    const created = await db.$transaction(async (tx) => {
      const supplier = await tx.supplier.create({
        data: {
          clinicId: ctx.clinicId,
          name: input.name,
          phoneE164,
          notes: input.notes ?? null,
        },
      });

      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "supplier.created",
          entityType: "supplier",
          entityId: supplier.id,
          metadata: {
            hasPhone: supplier.phoneE164 !== null,
            hasNotes: supplier.notes !== null,
          },
        },
      });

      return supplier;
    });

    return serializeSupplierDto(created, false);
  } catch (error) {
    rethrowIfDuplicateSupplierName(error);
  }
}

/**
 * Updates a clinic supplier (`PATCH /api/suppliers/[supplierId]`).
 */
export async function updateSupplier(
  ctx: AuthContext,
  rawSupplierId: string,
  rawInput: unknown
): Promise<SupplierDto> {
  const supplierId = supplierIdSchema.parse(rawSupplierId);
  const input = updateSupplierSchema.parse(rawInput);

  const normalizedPhone =
    input.phone === undefined
      ? undefined
      : input.phone === null
        ? null
        : normalizePhoneE164(input.phone, "EG");

  const db = getTenantDb(ctx);
  const existing = await db.supplier.findFirst({
    where: { id: supplierId },
  });
  if (!existing) {
    throw new NotFoundError("Supplier was not found.");
  }

  if (
    input.name !== undefined &&
    input.name !== existing.name &&
    existing.archivedAt === null
  ) {
    const conflict = await db.supplier.findFirst({
      where: {
        name: input.name,
        archivedAt: null,
        id: { not: existing.id },
      },
      select: { id: true },
    });
    if (conflict) {
      throw new ConflictError(
        "An active supplier with this name already exists in this clinic.",
        "SUPPLIER_NAME_CONFLICT"
      );
    }
  }

  try {
    const updated = await db.$transaction(async (tx) => {
      const supplier = await tx.supplier.update({
        where: {
          clinicId_id: {
            clinicId: ctx.clinicId,
            id: supplierId,
          },
        },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(normalizedPhone !== undefined ? { phoneE164: normalizedPhone } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });

      const updatedFields = Object.keys(input).filter(
        (key) => input[key as keyof UpdateSupplierInput] !== undefined
      );

      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "supplier.updated",
          entityType: "supplier",
          entityId: supplier.id,
          metadata: {
            updatedFields,
            hasPhone: supplier.phoneE164 !== null,
            hasNotes: supplier.notes !== null,
          },
        },
      });

      return supplier;
    });

    const hasHistoryMap = await loadSupplierHistoryMap(ctx, [updated.id]);
    return serializeSupplierDto(updated, hasHistoryMap.get(updated.id) ?? false);
  } catch (error) {
    rethrowIfDuplicateSupplierName(error);
  }
}

/**
 * Deletes a supplier ONLY when it has zero recorded `MaterialPriceObservation`
 * rows (`DELETE /api/suppliers/[supplierId]`). Otherwise throws 409 Conflict
 * (`SUPPLIER_HAS_HISTORY`).
 */
export async function deleteSupplier(
  ctx: AuthContext,
  rawSupplierId: string
): Promise<{ deleted: true; id: string }> {
  const supplierId = supplierIdSchema.parse(rawSupplierId);
  const db = getTenantDb(ctx);

  const existing = await db.supplier.findFirst({
    where: { id: supplierId },
    select: { id: true },
  });
  if (!existing) {
    throw new NotFoundError("Supplier was not found.");
  }

  const observationCount = await db.materialPriceObservation.count({
    where: { supplierId },
  });
  if (observationCount > 0) {
    throw new ConflictError(
      "This supplier has recorded price history and cannot be deleted. Archive it instead.",
      "SUPPLIER_HAS_HISTORY"
    );
  }

  await db.$transaction(async (tx) => {
    await tx.supplier.delete({
      where: {
        clinicId_id: {
          clinicId: ctx.clinicId,
          id: supplierId,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "supplier.deleted",
        entityType: "supplier",
        entityId: supplierId,
        metadata: {},
      },
    });
  });

  return { deleted: true, id: supplierId };
}

/**
 * Archives a supplier (`POST /api/suppliers/[supplierId]/archive`).
 */
export async function archiveSupplier(
  ctx: AuthContext,
  rawSupplierId: string
): Promise<SupplierDto> {
  const supplierId = supplierIdSchema.parse(rawSupplierId);
  const db = getTenantDb(ctx);

  const existing = await db.supplier.findFirst({
    where: { id: supplierId },
  });
  if (!existing) {
    throw new NotFoundError("Supplier was not found.");
  }

  const archivedAt = existing.archivedAt ?? nowUtc();

  const updated = await db.$transaction(async (tx) => {
    const supplier = await tx.supplier.update({
      where: {
        clinicId_id: {
          clinicId: ctx.clinicId,
          id: supplierId,
        },
      },
      data: { archivedAt },
    });

    if (existing.archivedAt === null) {
      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "supplier.archived",
          entityType: "supplier",
          entityId: supplierId,
          metadata: {},
        },
      });
    }

    return supplier;
  });

  const hasHistoryMap = await loadSupplierHistoryMap(ctx, [updated.id]);
  return serializeSupplierDto(updated, hasHistoryMap.get(updated.id) ?? false);
}

/**
 * Restores an archived supplier (`POST /api/suppliers/[supplierId]/restore`)
 * if no other active supplier in the clinic shares its name.
 */
export async function restoreSupplier(
  ctx: AuthContext,
  rawSupplierId: string
): Promise<SupplierDto> {
  const supplierId = supplierIdSchema.parse(rawSupplierId);
  const db = getTenantDb(ctx);

  const existing = await db.supplier.findFirst({
    where: { id: supplierId },
  });
  if (!existing) {
    throw new NotFoundError("Supplier was not found.");
  }

  if (existing.archivedAt !== null) {
    const conflict = await db.supplier.findFirst({
      where: {
        name: existing.name,
        archivedAt: null,
        id: { not: existing.id },
      },
      select: { id: true },
    });
    if (conflict) {
      throw new ConflictError(
        "Another active supplier with this name already exists in this clinic.",
        "SUPPLIER_NAME_CONFLICT"
      );
    }
  }

  try {
    const updated = await db.$transaction(async (tx) => {
      const supplier = await tx.supplier.update({
        where: {
          clinicId_id: {
            clinicId: ctx.clinicId,
            id: supplierId,
          },
        },
        data: { archivedAt: null },
      });

      if (existing.archivedAt !== null) {
        await tx.auditLog.create({
          data: {
            clinicId: ctx.clinicId,
            actorUserId: ctx.userId,
            actorSource: "MANUAL",
            action: "supplier.restored",
            entityType: "supplier",
            entityId: supplierId,
            metadata: {},
          },
        });
      }

      return supplier;
    });

    const hasHistoryMap = await loadSupplierHistoryMap(ctx, [updated.id]);
    return serializeSupplierDto(updated, hasHistoryMap.get(updated.id) ?? false);
  } catch (error) {
    rethrowIfDuplicateSupplierName(error);
  }
}
