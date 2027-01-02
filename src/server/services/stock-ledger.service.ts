import { type MaterialUnit, StockMovementType } from "@prisma/client";
import { z } from "zod";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { getTenantDb } from "@/server/db/tenant";
import { ConflictError, NotFoundError, ValidationError } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { nowUtc, toIsoUtc } from "@/server/lib/time";
import {
  materialIdSchema,
  serializeMaterialDto,
  type MaterialDto,
} from "@/server/services/material.service";
import {
  createLowStockAlertsTx,
  resolveOpenLowStockAlertsTx,
} from "@/server/services/stock-alerts.internal";

/**
 * Query parameters for `GET /api/materials/[materialId]/movements`.
 */
export const listStockMovementsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ListStockMovementsQuery = z.infer<typeof listStockMovementsQuerySchema>;

/**
 * Input schema for `POST /api/materials/[materialId]/movements`.
 * Enforces sign consistency per `movementType` and non-empty trimmed reason.
 */
export const recordStockMovementSchema = z
  .object({
    movementType: z.nativeEnum(StockMovementType),
    quantityDelta: z
      .number()
      .int("Quantity delta must be a whole number.")
      .refine((value) => value !== 0, "Quantity delta cannot be zero."),
    reason: z
      .string()
      .trim()
      .min(1, "A movement reason is required.")
      .max(300, "Reason must be 300 characters or fewer."),
  })
  .superRefine((data, ctx) => {
    if (data.movementType === "PURCHASE_IN" && data.quantityDelta <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantityDelta"],
        message: "Purchase additions must have a positive quantity delta.",
      });
    }
    if (
      (data.movementType === "USE_OUT" || data.movementType === "WASTE") &&
      data.quantityDelta >= 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantityDelta"],
        message: "Usage and waste movements must have a negative quantity delta.",
      });
    }
  });

export type RecordStockMovementInput = z.infer<typeof recordStockMovementSchema>;

export interface StockMovementDto {
  id: string;
  materialId: string;
  movementType: StockMovementType;
  quantityDelta: number;
  resultingOnHand: number;
  negativeStockFlag: boolean;
  reason: string;
  actorUserId: string;
  actorDisplayName: string;
  occurredAt: string;
  createdAt: string;
}

export interface ListStockMovementsResult {
  material: MaterialDto;
  items: StockMovementDto[];
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface RecordStockMovementResult {
  movement: StockMovementDto;
  material: MaterialDto;
  lowStockAlertCreated: boolean;
}

interface LockedMaterialRow {
  id: string;
  name: string;
  category: string | null;
  unit: MaterialUnit;
  low_stock_threshold: number | null;
  on_hand_quantity: number;
  archived_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * Lists paginated append-only stock movements for a clinic material, ordered
 * newest first (`occurredAt desc, id desc`), with actor display names.
 */
export async function listStockMovements(
  ctx: AuthContext,
  rawMaterialId: string,
  rawQuery: unknown
): Promise<ListStockMovementsResult> {
  const materialId = materialIdSchema.parse(rawMaterialId);
  const query = listStockMovementsQuerySchema.parse(rawQuery);
  const db = getTenantDb(ctx);

  const [clinic, material] = await Promise.all([
    getSystemDb().clinic.findUnique({
      where: { id: ctx.clinicId },
      select: { defaultLowStockThreshold: true },
    }),
    db.material.findFirst({ where: { id: materialId } }),
  ]);

  if (!clinic || !material) {
    throw new NotFoundError("Material was not found.");
  }

  const [totalCount, rows, openAlertCount] = await Promise.all([
    db.stockMovement.count({ where: { materialId } }),
    db.stockMovement.findMany({
      where: { materialId },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        actorMembership: {
          select: {
            user: {
              select: { displayName: true },
            },
          },
        },
      },
    }),
    db.notification.count({
      where: {
        type: "LOW_STOCK",
        status: "OPEN",
        relatedEntityType: "material",
        relatedEntityId: materialId,
        recipientUserId: ctx.userId,
      },
    }),
  ]);

  const items: StockMovementDto[] = rows.map((row) => ({
    id: row.id,
    materialId: row.materialId,
    movementType: row.movementType,
    quantityDelta: row.quantityDelta,
    resultingOnHand: row.resultingOnHand,
    negativeStockFlag: row.negativeStockFlag,
    reason: row.reason,
    actorUserId: row.actorUserId,
    actorDisplayName: row.actorMembership.user.displayName,
    occurredAt: toIsoUtc(row.occurredAt),
    createdAt: toIsoUtc(row.createdAt),
  }));

  return {
    material: serializeMaterialDto(
      material,
      clinic.defaultLowStockThreshold,
      openAlertCount,
      totalCount > 0
    ),
    items,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)),
    },
  };
}

/**
 * Records an immutable stock movement inside a row-locked PostgreSQL
 * transaction (`SELECT ... FOR UPDATE` on `materials`), atomically updating
 * `Material.onHandQuantity`, enforcing `Clinic.allowNegativeStock`, and
 * evaluating low-stock threshold crossings or recoveries.
 */
export async function recordStockMovement(
  ctx: AuthContext,
  rawMaterialId: string,
  rawInput: unknown
): Promise<RecordStockMovementResult> {
  const materialId = materialIdSchema.parse(rawMaterialId);
  const input = recordStockMovementSchema.parse(rawInput);

  return getSystemDb().$transaction(async (tx) => {
    const clinic = await tx.clinic.findUnique({
      where: { id: ctx.clinicId },
      select: {
        allowNegativeStock: true,
        defaultLowStockThreshold: true,
      },
    });
    if (!clinic) {
      throw new NotFoundError("Clinic workspace was not found.");
    }

    // Lock the material row inside this clinic boundary so concurrent movements
    // serialize cleanly and can never bypass negative-stock guards or drift.
    const lockedRows = await tx.$queryRaw<LockedMaterialRow[]>`
      SELECT
        id,
        name,
        category,
        unit,
        low_stock_threshold,
        on_hand_quantity,
        archived_at,
        created_at,
        updated_at
      FROM materials
      WHERE id = ${materialId} AND clinic_id = ${ctx.clinicId}
      FOR UPDATE
    `;

    const locked = lockedRows[0];
    if (!locked) {
      throw new NotFoundError("Material was not found.");
    }

    if (locked.archived_at !== null) {
      throw new ConflictError(
        "Archived materials cannot receive stock movements. Restore the material first.",
        "MATERIAL_ARCHIVED"
      );
    }

    const prevOnHand = locked.on_hand_quantity;
    const nextOnHand = prevOnHand + input.quantityDelta;

    if (nextOnHand < 0 && !clinic.allowNegativeStock) {
      throw new ValidationError(
        "This movement would make stock negative, which is disabled in clinic settings.",
        "NEGATIVE_STOCK_NOT_ALLOWED"
      );
    }

    const occurredAt = nowUtc();
    const negativeStockFlag = nextOnHand < 0;

    const movement = await tx.stockMovement.create({
      data: {
        clinicId: ctx.clinicId,
        materialId: locked.id,
        movementType: input.movementType,
        quantityDelta: input.quantityDelta,
        resultingOnHand: nextOnHand,
        negativeStockFlag,
        reason: input.reason,
        actorUserId: ctx.userId,
        occurredAt,
      },
    });

    const updatedMaterial = await tx.material.update({
      where: {
        clinicId_id: {
          clinicId: ctx.clinicId,
          id: locked.id,
        },
      },
      data: {
        onHandQuantity: nextOnHand,
      },
    });

    const effectiveThreshold =
      locked.low_stock_threshold ?? clinic.defaultLowStockThreshold;
    let lowStockAlertCreated = false;

    if (prevOnHand >= effectiveThreshold && nextOnHand < effectiveThreshold) {
      const inserted = await createLowStockAlertsTx(tx, {
        clinicId: ctx.clinicId,
        materialId: locked.id,
        materialName: locked.name,
        unit: locked.unit,
        onHandQuantity: nextOnHand,
        effectiveThreshold,
        triggerId: movement.id,
      });
      lowStockAlertCreated = inserted > 0;
    } else if (nextOnHand >= effectiveThreshold) {
      await resolveOpenLowStockAlertsTx(tx, ctx.clinicId, locked.id);
    }

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "stock.movement_recorded",
        entityType: "stock_movement",
        entityId: movement.id,
        metadata: {
          materialId: locked.id,
          movementType: movement.movementType,
          quantityDelta: movement.quantityDelta,
          resultingOnHand: movement.resultingOnHand,
          negativeStockFlag: movement.negativeStockFlag,
        },
      },
    });

    const openAlertCount = await tx.notification.count({
      where: {
        clinicId: ctx.clinicId,
        type: "LOW_STOCK",
        status: "OPEN",
        relatedEntityType: "material",
        relatedEntityId: locked.id,
        recipientUserId: ctx.userId,
      },
    });

    return {
      movement: {
        id: movement.id,
        materialId: movement.materialId,
        movementType: movement.movementType,
        quantityDelta: movement.quantityDelta,
        resultingOnHand: movement.resultingOnHand,
        negativeStockFlag: movement.negativeStockFlag,
        reason: movement.reason,
        actorUserId: movement.actorUserId,
        actorDisplayName: ctx.user.displayName,
        occurredAt: toIsoUtc(movement.occurredAt),
        createdAt: toIsoUtc(movement.createdAt),
      },
      material: serializeMaterialDto(
        updatedMaterial,
        clinic.defaultLowStockThreshold,
        openAlertCount,
        true
      ),
      lowStockAlertCreated,
    };
  });
}

export interface StockProjectionDriftItem {
  clinicId: string;
  materialId: string;
  projectedOnHand: number;
  ledgerSum: number;
  driftDelta: number;
}

export interface StockProjectionDriftCheckResult {
  checkedMaterials: number;
  driftCount: number;
  drifts: StockProjectionDriftItem[];
}

interface DriftQueryRow {
  clinic_id: string;
  material_id: string;
  projected_on_hand: number;
  ledger_sum: bigint | number;
}

/**
 * Compares `materials.on_hand_quantity` against `COALESCE(SUM(stock_movements.quantity_delta), 0)`
 * across all clinics (or a single clinic in tests). Logs a structured summary
 * on zero drift, or logs an error with IDs and numeric deltas only and writes
 * `stock.projection_drift_detected` audit logs without mutating ledger rows.
 */
export async function runStockProjectionDriftCheck(options?: {
  clinicId?: string;
}): Promise<StockProjectionDriftCheckResult> {
  const db = getSystemDb();

  const rows = options?.clinicId
    ? await db.$queryRaw<DriftQueryRow[]>`
        SELECT
          m.clinic_id,
          m.id AS material_id,
          m.on_hand_quantity AS projected_on_hand,
          COALESCE(SUM(sm.quantity_delta), 0) AS ledger_sum
        FROM materials m
        LEFT JOIN stock_movements sm
          ON sm.clinic_id = m.clinic_id AND sm.material_id = m.id
        WHERE m.clinic_id = ${options.clinicId}
        GROUP BY m.clinic_id, m.id, m.on_hand_quantity
      `
    : await db.$queryRaw<DriftQueryRow[]>`
        SELECT
          m.clinic_id,
          m.id AS material_id,
          m.on_hand_quantity AS projected_on_hand,
          COALESCE(SUM(sm.quantity_delta), 0) AS ledger_sum
        FROM materials m
        LEFT JOIN stock_movements sm
          ON sm.clinic_id = m.clinic_id AND sm.material_id = m.id
        GROUP BY m.clinic_id, m.id, m.on_hand_quantity
      `;

  const drifts: StockProjectionDriftItem[] = [];

  for (const row of rows) {
    const projectedOnHand = Number(row.projected_on_hand);
    const ledgerSum = Number(row.ledger_sum);
    const driftDelta = projectedOnHand - ledgerSum;

    if (driftDelta !== 0) {
      drifts.push({
        clinicId: row.clinic_id,
        materialId: row.material_id,
        projectedOnHand,
        ledgerSum,
        driftDelta,
      });
    }
  }

  if (drifts.length === 0) {
    logger.info(
      {
        checkedMaterials: rows.length,
        driftCount: 0,
        clinicId: options?.clinicId,
      },
      "Stock projection drift check completed with zero drift"
    );
  } else {
    logger.error(
      {
        checkedMaterials: rows.length,
        driftCount: drifts.length,
        drifts,
      },
      "Stock projection drift detected between materials and stock_movements"
    );

    // Record one audit entry per drifted material without altering ledger rows.
    await db.auditLog.createMany({
      data: drifts.map((drift) => ({
        clinicId: drift.clinicId,
        actorUserId: null,
        actorSource: "JOB",
        action: "stock.projection_drift_detected",
        entityType: "material",
        entityId: drift.materialId,
        metadata: {
          projectedOnHand: drift.projectedOnHand,
          ledgerSum: drift.ledgerSum,
          driftDelta: drift.driftDelta,
        },
      })),
    });
  }

  return {
    checkedMaterials: rows.length,
    driftCount: drifts.length,
    drifts,
  };
}
