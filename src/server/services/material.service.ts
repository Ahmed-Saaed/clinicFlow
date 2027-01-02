import { MaterialUnit, Prisma } from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { getTenantDb } from "@/server/db/tenant";
import { ConflictError, NotFoundError } from "@/server/lib/errors";
import { nowUtc, toIsoUtc } from "@/server/lib/time";
import {
  createLowStockAlertsTx,
  resolveOpenLowStockAlertsTx,
} from "@/server/services/stock-alerts.internal";

/**
 * Validated UUID schema for material route parameters.
 */
export const materialIdSchema = z.string().uuid("Invalid material ID.");

/**
 * Query parameters for `GET /api/materials`.
 */
export const listMaterialsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.string().trim().max(80).optional(),
  lowStockOnly: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => value === true || value === "true"),
  includeArchived: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => value === true || value === "true"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ListMaterialsQuery = z.infer<typeof listMaterialsQuerySchema>;

const optionalCategorySchema = z
  .string()
  .trim()
  .max(80, "Category must be 80 characters or fewer.")
  .nullable()
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null || value.length === 0) return null;
    return value;
  });

const optionalThresholdSchema = z
  .number()
  .int("Low stock threshold must be a whole number.")
  .min(0, "Low stock threshold cannot be negative.")
  .nullable()
  .optional();

/**
 * Input schema for creating a clinic material (`POST /api/materials`).
 * Direct `onHandQuantity` assignment is explicitly forbidden.
 */
export const createMaterialSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Material name is required.")
    .max(120, "Material name must be 120 characters or fewer."),
  unit: z.nativeEnum(MaterialUnit),
  category: optionalCategorySchema,
  lowStockThreshold: optionalThresholdSchema,
  onHandQuantity: z
    .never({
      message:
        "Stock quantity cannot be set directly. Record a stock movement instead.",
    })
    .optional(),
});

export type CreateMaterialInput = z.infer<typeof createMaterialSchema>;

/**
 * Input schema for updating a clinic material (`PATCH /api/materials/[materialId]`).
 * Direct `onHandQuantity` overwrite is explicitly forbidden.
 */
export const updateMaterialSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Material name is required.")
      .max(120, "Material name must be 120 characters or fewer.")
      .optional(),
    unit: z.nativeEnum(MaterialUnit).optional(),
    category: optionalCategorySchema,
    lowStockThreshold: optionalThresholdSchema,
    onHandQuantity: z
      .never({
        message:
          "Stock quantity cannot be overwritten directly. Record a stock movement instead.",
      })
      .optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.unit !== undefined ||
      data.category !== undefined ||
      data.lowStockThreshold !== undefined,
    { message: "At least one material field must be provided." }
  );

export type UpdateMaterialInput = z.infer<typeof updateMaterialSchema>;

export interface MaterialDto {
  id: string;
  name: string;
  category: string | null;
  unit: MaterialUnit;
  lowStockThreshold: number | null;
  effectiveThreshold: number;
  onHandQuantity: number;
  isLowStock: boolean;
  openAlertCount: number;
  hasHistory: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MaterialPagination {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface ListMaterialsResult {
  items: MaterialDto[];
  categories: string[];
  clinicDefaultThreshold: number;
  allowNegativeStock: boolean;
  pagination: MaterialPagination;
}

/**
 * Converts a Prisma material row plus computed counters into a public API DTO.
 */
export function serializeMaterialDto(
  row: {
    id: string;
    name: string;
    category: string | null;
    unit: MaterialUnit;
    lowStockThreshold: number | null;
    onHandQuantity: number;
    archivedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  },
  clinicDefaultThreshold: number,
  openAlertCount: number,
  hasHistory: boolean
): MaterialDto {
  const effectiveThreshold = row.lowStockThreshold ?? clinicDefaultThreshold;
  const isLowStock = row.archivedAt === null && row.onHandQuantity < effectiveThreshold;

  return {
    id: row.id,
    name: row.name,
    category: row.category,
    unit: row.unit,
    lowStockThreshold: row.lowStockThreshold,
    effectiveThreshold,
    onHandQuantity: row.onHandQuantity,
    isLowStock,
    openAlertCount,
    hasHistory,
    archivedAt: row.archivedAt ? toIsoUtc(row.archivedAt) : null,
    createdAt: toIsoUtc(row.createdAt),
    updatedAt: toIsoUtc(row.updatedAt),
  };
}

/**
 * Fetches live clinic stock settings directly from PostgreSQL so calculations
 * always reflect the latest owner settings.
 */
async function getClinicStockSettings(clinicId: string): Promise<{
  defaultLowStockThreshold: number;
  allowNegativeStock: boolean;
}> {
  const clinic = await getSystemDb().clinic.findUnique({
    where: { id: clinicId },
    select: {
      defaultLowStockThreshold: true,
      allowNegativeStock: true,
    },
  });

  if (!clinic) {
    throw new NotFoundError("Clinic workspace was not found.");
  }

  return clinic;
}

/**
 * Maps Prisma unique constraint errors on active material names to 409 Conflict.
 */
function rethrowIfDuplicateMaterialName(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throw new ConflictError(
      "An active material with this name already exists in this clinic.",
      "MATERIAL_NAME_CONFLICT"
    );
  }
  throw error;
}

/**
 * Loads open LOW_STOCK alert counts (unique per material for the clinic's
 * active open cycle) and history flags for a page of materials.
 */
async function loadMaterialMetadataMaps(
  ctx: AuthContext,
  materialIds: string[]
): Promise<{
  openAlertCountByMaterial: Map<string, number>;
  hasHistoryByMaterial: Map<string, boolean>;
}> {
  const openAlertCountByMaterial = new Map<string, number>();
  const hasHistoryByMaterial = new Map<string, boolean>();

  if (materialIds.length === 0) {
    return { openAlertCountByMaterial, hasHistoryByMaterial };
  }

  const db = getTenantDb(ctx);

  const [openAlerts, movements, priceObs, alertRules] = await Promise.all([
    db.notification.groupBy({
      by: ["relatedEntityId"],
      where: {
        type: "LOW_STOCK",
        status: "OPEN",
        relatedEntityType: "material",
        relatedEntityId: { in: materialIds },
        recipientUserId: ctx.userId,
      },
      _count: { _all: true },
    }),
    db.stockMovement.groupBy({
      by: ["materialId"],
      where: { materialId: { in: materialIds } },
      _count: { _all: true },
    }),
    db.materialPriceObservation.groupBy({
      by: ["materialId"],
      where: { materialId: { in: materialIds } },
      _count: { _all: true },
    }),
    db.materialPriceAlertRule.groupBy({
      by: ["materialId"],
      where: { materialId: { in: materialIds } },
      _count: { _all: true },
    }),
  ]);

  for (const row of openAlerts) {
    if (row.relatedEntityId) {
      openAlertCountByMaterial.set(row.relatedEntityId, row._count._all);
    }
  }

  for (const row of movements) {
    if (row._count._all > 0) hasHistoryByMaterial.set(row.materialId, true);
  }
  for (const row of priceObs) {
    if (row._count._all > 0) hasHistoryByMaterial.set(row.materialId, true);
  }
  for (const row of alertRules) {
    if (row.materialId && row._count._all > 0) {
      hasHistoryByMaterial.set(row.materialId, true);
    }
  }

  return { openAlertCountByMaterial, hasHistoryByMaterial };
}

/**
 * Lists clinic materials with search, category, low-stock, archive filtering,
 * and pagination (`GET /api/materials`).
 */
export async function listMaterials(
  ctx: AuthContext,
  rawQuery: unknown
): Promise<ListMaterialsResult> {
  const query = listMaterialsQuerySchema.parse(rawQuery);
  const db = getTenantDb(ctx);
  const clinicSettings = await getClinicStockSettings(ctx.clinicId);

  const baseWhere: Prisma.MaterialWhereInput = {
    ...(query.includeArchived ? {} : { archivedAt: null }),
    ...(query.category ? { category: query.category } : {}),
    ...(query.q
      ? {
          OR: [
            { name: { contains: query.q, mode: "insensitive" } },
            { category: { contains: query.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  // Distinct non-null categories for the filter dropdown.
  const categoryRows = await db.material.findMany({
    where: {
      ...(query.includeArchived ? {} : { archivedAt: null }),
      category: { not: null },
    },
    select: { category: true },
    distinct: ["category"],
    orderBy: { category: "asc" },
  });
  const categories = categoryRows
    .map((row) => row.category)
    .filter((value): value is string => Boolean(value));

  let pageRows: Array<{
    id: string;
    name: string;
    category: string | null;
    unit: MaterialUnit;
    lowStockThreshold: number | null;
    onHandQuantity: number;
    archivedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];
  let totalCount = 0;

  if (query.lowStockOnly) {
    // Low-stock compares onHandQuantity against COALESCE(lowStockThreshold, clinicDefault).
    // Filter using the clinic's tenant-scoped rows and paginate accurately.
    const candidates = await db.material.findMany({
      where: {
        ...baseWhere,
        archivedAt: null,
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });

    const filtered = candidates.filter((item) => {
      const effective =
        item.lowStockThreshold ?? clinicSettings.defaultLowStockThreshold;
      return item.onHandQuantity < effective;
    });

    totalCount = filtered.length;
    const offset = (query.page - 1) * query.pageSize;
    pageRows = filtered.slice(offset, offset + query.pageSize);
  } else {
    const [count, rows] = await Promise.all([
      db.material.count({ where: baseWhere }),
      db.material.findMany({
        where: baseWhere,
        orderBy: [{ archivedAt: "asc" }, { name: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    totalCount = count;
    pageRows = rows;
  }

  const { openAlertCountByMaterial, hasHistoryByMaterial } =
    await loadMaterialMetadataMaps(
      ctx,
      pageRows.map((row) => row.id)
    );

  const items = pageRows.map((row) =>
    serializeMaterialDto(
      row,
      clinicSettings.defaultLowStockThreshold,
      openAlertCountByMaterial.get(row.id) ?? 0,
      hasHistoryByMaterial.get(row.id) ?? false
    )
  );

  return {
    items,
    categories,
    clinicDefaultThreshold: clinicSettings.defaultLowStockThreshold,
    allowNegativeStock: clinicSettings.allowNegativeStock,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)),
    },
  };
}

/**
 * Fetches a single clinic material by ID (`GET /api/materials/[materialId]`).
 */
export async function getMaterialById(
  ctx: AuthContext,
  rawMaterialId: string
): Promise<MaterialDto> {
  const materialId = materialIdSchema.parse(rawMaterialId);
  const db = getTenantDb(ctx);
  const [clinicSettings, material] = await Promise.all([
    getClinicStockSettings(ctx.clinicId),
    db.material.findFirst({ where: { id: materialId } }),
  ]);

  if (!material) {
    throw new NotFoundError("Material was not found.");
  }

  const { openAlertCountByMaterial, hasHistoryByMaterial } =
    await loadMaterialMetadataMaps(ctx, [material.id]);

  return serializeMaterialDto(
    material,
    clinicSettings.defaultLowStockThreshold,
    openAlertCountByMaterial.get(material.id) ?? 0,
    hasHistoryByMaterial.get(material.id) ?? false
  );
}

/**
 * Creates a new active clinic material with initial `onHandQuantity = 0`
 * (`POST /api/materials`).
 */
export async function createMaterial(
  ctx: AuthContext,
  rawInput: unknown
): Promise<MaterialDto> {
  const input = createMaterialSchema.parse(rawInput);
  const db = getTenantDb(ctx);
  const clinicSettings = await getClinicStockSettings(ctx.clinicId);

  const existingActive = await db.material.findFirst({
    where: {
      name: input.name,
      archivedAt: null,
    },
    select: { id: true },
  });

  if (existingActive) {
    throw new ConflictError(
      "An active material with this name already exists in this clinic.",
      "MATERIAL_NAME_CONFLICT"
    );
  }

  try {
    const created = await db.$transaction(async (tx) => {
      const material = await tx.material.create({
        data: {
          clinicId: ctx.clinicId,
          name: input.name,
          unit: input.unit,
          category: input.category ?? null,
          lowStockThreshold: input.lowStockThreshold ?? null,
          onHandQuantity: 0,
        },
      });

      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "material.created",
          entityType: "material",
          entityId: material.id,
          metadata: {
            unit: material.unit,
            hasCategory: material.category !== null,
            hasCustomThreshold: material.lowStockThreshold !== null,
          },
        },
      });

      return material;
    });

    return serializeMaterialDto(
      created,
      clinicSettings.defaultLowStockThreshold,
      0,
      false
    );
  } catch (error) {
    rethrowIfDuplicateMaterialName(error);
  }
}

/**
 * Updates material metadata (`PATCH /api/materials/[materialId]`) and
 * evaluates low-stock threshold crossings or recoveries atomically when
 * `lowStockThreshold` changes.
 */
export async function updateMaterial(
  ctx: AuthContext,
  rawMaterialId: string,
  rawInput: unknown
): Promise<MaterialDto> {
  const materialId = materialIdSchema.parse(rawMaterialId);
  const input = updateMaterialSchema.parse(rawInput);

  try {
    const { updated, defaultThreshold } = await getSystemDb().$transaction(
      async (tx) => {
        const clinic = await tx.clinic.findUnique({
          where: { id: ctx.clinicId },
          select: { defaultLowStockThreshold: true },
        });
        if (!clinic) {
          throw new NotFoundError("Clinic workspace was not found.");
        }

        const existing = await tx.material.findFirst({
          where: { id: materialId, clinicId: ctx.clinicId },
        });
        if (!existing) {
          throw new NotFoundError("Material was not found.");
        }

        // Check active name uniqueness when renaming an active material.
        if (
          input.name !== undefined &&
          input.name !== existing.name &&
          existing.archivedAt === null
        ) {
          const conflict = await tx.material.findFirst({
            where: {
              clinicId: ctx.clinicId,
              name: input.name,
              archivedAt: null,
              id: { not: existing.id },
            },
            select: { id: true },
          });
          if (conflict) {
            throw new ConflictError(
              "An active material with this name already exists in this clinic.",
              "MATERIAL_NAME_CONFLICT"
            );
          }
        }

        const updatedMaterial = await tx.material.update({
          where: {
            clinicId_id: {
              clinicId: ctx.clinicId,
              id: materialId,
            },
          },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.unit !== undefined ? { unit: input.unit } : {}),
            ...(input.category !== undefined ? { category: input.category } : {}),
            ...(input.lowStockThreshold !== undefined
              ? { lowStockThreshold: input.lowStockThreshold }
              : {}),
          },
        });

        // Re-evaluate threshold alerts if threshold changed on an active material.
        if (
          input.lowStockThreshold !== undefined &&
          updatedMaterial.archivedAt === null
        ) {
          const prevEffective =
            existing.lowStockThreshold ?? clinic.defaultLowStockThreshold;
          const nextEffective =
            updatedMaterial.lowStockThreshold ?? clinic.defaultLowStockThreshold;

          if (
            updatedMaterial.onHandQuantity >= prevEffective &&
            updatedMaterial.onHandQuantity < nextEffective
          ) {
            await createLowStockAlertsTx(tx, {
              clinicId: ctx.clinicId,
              materialId: updatedMaterial.id,
              materialName: updatedMaterial.name,
              unit: updatedMaterial.unit,
              onHandQuantity: updatedMaterial.onHandQuantity,
              effectiveThreshold: nextEffective,
              triggerId: `threshold-${nowUtc().getTime()}`,
            });
          } else if (updatedMaterial.onHandQuantity >= nextEffective) {
            await resolveOpenLowStockAlertsTx(tx, ctx.clinicId, updatedMaterial.id);
          }
        }

        const updatedFields = Object.keys(input).filter(
          (key) => input[key as keyof UpdateMaterialInput] !== undefined
        );

        await tx.auditLog.create({
          data: {
            clinicId: ctx.clinicId,
            actorUserId: ctx.userId,
            actorSource: "MANUAL",
            action: "material.updated",
            entityType: "material",
            entityId: updatedMaterial.id,
            metadata: {
              updatedFields,
              hasCustomThreshold: updatedMaterial.lowStockThreshold !== null,
            },
          },
        });

        return {
          updated: updatedMaterial,
          defaultThreshold: clinic.defaultLowStockThreshold,
        };
      }
    );

    const { openAlertCountByMaterial, hasHistoryByMaterial } =
      await loadMaterialMetadataMaps(ctx, [updated.id]);

    return serializeMaterialDto(
      updated,
      defaultThreshold,
      openAlertCountByMaterial.get(updated.id) ?? 0,
      hasHistoryByMaterial.get(updated.id) ?? false
    );
  } catch (error) {
    rethrowIfDuplicateMaterialName(error);
  }
}

/**
 * Deletes a clinic material ONLY when it has zero recorded stock movements,
 * price observations, or price alert rules (`DELETE /api/materials/[materialId]`).
 * Otherwise returns 409 Conflict (`MATERIAL_HAS_HISTORY`).
 */
export async function deleteMaterial(
  ctx: AuthContext,
  rawMaterialId: string
): Promise<{ deleted: true; id: string }> {
  const materialId = materialIdSchema.parse(rawMaterialId);
  const db = getTenantDb(ctx);

  const existing = await db.material.findFirst({
    where: { id: materialId },
    select: { id: true },
  });
  if (!existing) {
    throw new NotFoundError("Material was not found.");
  }

  const [movementCount, priceObsCount, alertRuleCount] = await Promise.all([
    db.stockMovement.count({ where: { materialId } }),
    db.materialPriceObservation.count({ where: { materialId } }),
    db.materialPriceAlertRule.count({ where: { materialId } }),
  ]);

  if (movementCount > 0 || priceObsCount > 0 || alertRuleCount > 0) {
    throw new ConflictError(
      "This material has recorded stock or price history and cannot be deleted. Archive it instead.",
      "MATERIAL_HAS_HISTORY"
    );
  }

  await db.$transaction(async (tx) => {
    await tx.material.delete({
      where: {
        clinicId_id: {
          clinicId: ctx.clinicId,
          id: materialId,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "material.deleted",
        entityType: "material",
        entityId: materialId,
        metadata: {},
      },
    });
  });

  return { deleted: true, id: materialId };
}

/**
 * Archives a material (`POST /api/materials/[materialId]/archive`), resolving
 * any open `LOW_STOCK` notifications for that material.
 */
export async function archiveMaterial(
  ctx: AuthContext,
  rawMaterialId: string
): Promise<MaterialDto> {
  const materialId = materialIdSchema.parse(rawMaterialId);
  const clinicSettings = await getClinicStockSettings(ctx.clinicId);

  const archived = await getSystemDb().$transaction(async (tx) => {
    const existing = await tx.material.findFirst({
      where: { id: materialId, clinicId: ctx.clinicId },
    });
    if (!existing) {
      throw new NotFoundError("Material was not found.");
    }

    const archivedAt = existing.archivedAt ?? nowUtc();

    const updated = await tx.material.update({
      where: {
        clinicId_id: {
          clinicId: ctx.clinicId,
          id: materialId,
        },
      },
      data: { archivedAt },
    });

    const resolvedAlertCount = await resolveOpenLowStockAlertsTx(
      tx,
      ctx.clinicId,
      materialId
    );

    if (existing.archivedAt === null) {
      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "material.archived",
          entityType: "material",
          entityId: materialId,
          metadata: {
            resolvedAlertCount,
          },
        },
      });
    }

    return updated;
  });

  const { hasHistoryByMaterial } = await loadMaterialMetadataMaps(ctx, [archived.id]);

  return serializeMaterialDto(
    archived,
    clinicSettings.defaultLowStockThreshold,
    0,
    hasHistoryByMaterial.get(archived.id) ?? false
  );
}

/**
 * Restores an archived material (`POST /api/materials/[materialId]/restore`)
 * if no other active material in the clinic already uses the same name.
 */
export async function restoreMaterial(
  ctx: AuthContext,
  rawMaterialId: string
): Promise<MaterialDto> {
  const materialId = materialIdSchema.parse(rawMaterialId);
  const db = getTenantDb(ctx);
  const clinicSettings = await getClinicStockSettings(ctx.clinicId);

  const existing = await db.material.findFirst({
    where: { id: materialId },
  });
  if (!existing) {
    throw new NotFoundError("Material was not found.");
  }

  if (existing.archivedAt !== null) {
    const conflict = await db.material.findFirst({
      where: {
        name: existing.name,
        archivedAt: null,
        id: { not: existing.id },
      },
      select: { id: true },
    });
    if (conflict) {
      throw new ConflictError(
        "Another active material with this name already exists in this clinic.",
        "MATERIAL_NAME_CONFLICT"
      );
    }
  }

  try {
    const restored = await db.$transaction(async (tx) => {
      const updated = await tx.material.update({
        where: {
          clinicId_id: {
            clinicId: ctx.clinicId,
            id: materialId,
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
            action: "material.restored",
            entityType: "material",
            entityId: materialId,
            metadata: {},
          },
        });
      }

      return updated;
    });

    const { openAlertCountByMaterial, hasHistoryByMaterial } =
      await loadMaterialMetadataMaps(ctx, [restored.id]);

    return serializeMaterialDto(
      restored,
      clinicSettings.defaultLowStockThreshold,
      openAlertCountByMaterial.get(restored.id) ?? 0,
      hasHistoryByMaterial.get(restored.id) ?? false
    );
  } catch (error) {
    rethrowIfDuplicateMaterialName(error);
  }
}
