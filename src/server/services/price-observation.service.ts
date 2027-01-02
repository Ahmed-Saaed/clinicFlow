import {
  PriceAlertDirection,
  PriceSourceType,
  Prisma,
  type MaterialUnit,
} from "@prisma/client";
import { z } from "zod";
import { hasPermission, resolveEffectivePermissions } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { ConflictError, ForbiddenError, NotFoundError } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { CLINIC_TIMEZONE, formatInCairo, nowUtc, toIsoUtc } from "@/server/lib/time";
import { materialIdSchema } from "@/server/services/material.service";
import { supplierIdSchema } from "@/server/services/supplier.service";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;

/**
 * Parses a strict `YYYY-MM-DD` date string into a UTC-midnight Date suitable
 * for PostgreSQL `@db.Date` columns, rejecting invalid calendar dates like
 * `2027-02-30`.
 */
export function parseObservedDateOnly(value: string): Date | null {
  const trimmed = value.trim();
  if (!ISO_DATE_RE.test(trimmed)) {
    return null;
  }

  const [yearStr, monthStr, dayStr] = trimmed.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return utcDate;
}

/**
 * Formats a `@db.Date` UTC-midnight Date back to `YYYY-MM-DD`.
 */
export function formatDateOnlyIso(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Computes how many calendar days old an observed date is relative to today
 * in `Africa/Cairo`. Future dates clamp to `0`.
 */
export function computeObservedAgeDays(
  observedAt: Date,
  referenceNow: Date = nowUtc()
): number {
  const todayCairoIso = formatInCairo(referenceNow, "yyyy-MM-dd");
  const todayUtcMidnight = parseObservedDateOnly(todayCairoIso);
  if (!todayUtcMidnight) {
    return 0;
  }

  const observedUtcMidnight = Date.UTC(
    observedAt.getUTCFullYear(),
    observedAt.getUTCMonth(),
    observedAt.getUTCDate()
  );
  const diffDays = Math.floor(
    (todayUtcMidnight.getTime() - observedUtcMidnight) / (24 * 60 * 60 * 1000)
  );
  return Math.max(0, diffDays);
}

/**
 * Input schema for `POST /api/materials/[materialId]/prices`.
 * Requires supplier, non-negative integer minor-unit price, unit priced,
 * observed date, source type, and non-empty source reference.
 */
export const recordPriceObservationSchema = z.object({
  supplierId: supplierIdSchema,
  unitPriceMinor: z
    .number()
    .int("Price must be a whole number in minor units.")
    .min(0, "Price cannot be negative.")
    .max(1_000_000_000, "Price exceeds maximum allowed value."),
  currencyCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(CURRENCY_CODE_RE, "Currency code must be a 3-letter ISO code.")
    .optional(),
  quantityPriced: z
    .number()
    .finite("Quantity priced must be a valid number.")
    .positive("Quantity priced must be greater than zero.")
    .max(1_000_000, "Quantity priced exceeds maximum allowed value.")
    .default(1),
  unitPriced: z
    .string()
    .trim()
    .min(1, "Unit priced is required.")
    .max(80, "Unit priced must be 80 characters or fewer."),
  observedAt: z
    .string()
    .trim()
    .min(1, "Observed date is required.")
    .refine(
      (value) => parseObservedDateOnly(value) !== null,
      "Observed date must be a valid YYYY-MM-DD date."
    ),
  sourceType: z.nativeEnum(PriceSourceType, {
    error: "Source type is required.",
  }),
  sourceReference: z
    .string()
    .trim()
    .min(1, "Source reference is required.")
    .max(200, "Source reference must be 200 characters or fewer."),
  notes: z
    .string()
    .trim()
    .max(500, "Notes must be 500 characters or fewer.")
    .nullable()
    .optional()
    .transform((value) => {
      if (value === undefined || value === null || value.length === 0) {
        return null;
      }
      return value;
    }),
});

export type RecordPriceObservationInput = z.infer<typeof recordPriceObservationSchema>;

/**
 * Query parameters for `GET /api/materials/[materialId]/prices`.
 */
export const listPriceObservationsQuerySchema = z.object({
  supplierId: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value && value.length > 0 ? value : undefined))
    .pipe(supplierIdSchema.optional()),
  currencyCode: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .transform((value) => (value && value.length > 0 ? value : undefined))
    .pipe(
      z
        .string()
        .regex(CURRENCY_CODE_RE, "Currency code must be a 3-letter ISO code.")
        .optional()
    ),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ListPriceObservationsQuery = z.infer<
  typeof listPriceObservationsQuerySchema
>;

export interface PriceComparisonDto {
  priorObservationId: string;
  priorUnitPriceMinor: number;
  priorObservedAt: string;
  absoluteChangeMinor: number;
  /** Percentage change rounded to 2 decimals, or `null` when prior price was 0. */
  percentageChange: number | null;
  percentageUnavailableReason: "PRIOR_PRICE_ZERO" | null;
}

export interface PriceObservationDto {
  id: string;
  materialId: string;
  supplierId: string;
  supplierName: string;
  unitPriceMinor: number;
  currencyCode: string;
  quantityPriced: number;
  unitPriced: string;
  observedAt: string;
  observedAgeDays: number;
  sourceType: PriceSourceType;
  sourceReference: string;
  notes: string | null;
  createdByUserId: string;
  createdByDisplayName: string;
  createdAt: string;
  comparison: PriceComparisonDto | null;
}

export interface LatestSupplierPriceDto {
  supplierId: string;
  supplierName: string;
  currencyCode: string;
  observation: PriceObservationDto;
}

export interface ListMaterialPriceHistoryResult {
  material: {
    id: string;
    name: string;
    unit: MaterialUnit;
    archivedAt: string | null;
  };
  /** Latest observation per `(supplierId, currencyCode)` — never cross-supplier averages. */
  latestBySupplier: LatestSupplierPriceDto[];
  /** Chronological observations, newest first, with per-supplier deltas. */
  items: PriceObservationDto[];
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface RecordPriceObservationResult {
  observation: PriceObservationDto;
  deduplicated: boolean;
  alertTriggered: boolean;
  alertsCreated: number;
}

interface PriorObservationSnapshot {
  id: string;
  unitPriceMinor: number;
  observedAt: Date;
}

/**
 * Pure price comparison calculator (TECHNICAL_SPEC §4).
 *
 * - Returns `null` when there is no earlier observation for the same
 *   `(clinic, material, supplier, currency)`.
 * - Explicitly guards `old_price_minor === 0`: never divides by zero, returns
 *   exact `absoluteChangeMinor`, sets `percentageChange = null`, and marks
 *   `percentageUnavailableReason = "PRIOR_PRICE_ZERO"`.
 */
export function computePriceComparison(
  newUnitPriceMinor: number,
  prior: PriorObservationSnapshot | null
): PriceComparisonDto | null {
  if (!prior) {
    return null;
  }

  const absoluteChangeMinor = newUnitPriceMinor - prior.unitPriceMinor;

  if (prior.unitPriceMinor === 0) {
    return {
      priorObservationId: prior.id,
      priorUnitPriceMinor: 0,
      priorObservedAt: formatDateOnlyIso(prior.observedAt),
      absoluteChangeMinor,
      percentageChange: null,
      percentageUnavailableReason: "PRIOR_PRICE_ZERO",
    };
  }

  const rawPercent = (absoluteChangeMinor / prior.unitPriceMinor) * 100;
  const percentageChange = Math.round(rawPercent * 100) / 100;

  return {
    priorObservationId: prior.id,
    priorUnitPriceMinor: prior.unitPriceMinor,
    priorObservedAt: formatDateOnlyIso(prior.observedAt),
    absoluteChangeMinor,
    percentageChange,
    percentageUnavailableReason: null,
  };
}

/**
 * Evaluates whether an alert rule triggers for a computed percentage change.
 * When `percentageChange` is `null` (no prior price or prior price was 0),
 * percentage-based alerts never trigger.
 */
export function evaluatePriceAlertRule(
  rule: {
    direction: PriceAlertDirection;
    thresholdPercent: number;
    enabled: boolean;
  } | null,
  percentageChange: number | null
): boolean {
  if (!rule || !rule.enabled || percentageChange === null) {
    return false;
  }

  if (rule.direction === "INCREASE") {
    return percentageChange >= rule.thresholdPercent;
  }

  if (rule.direction === "DECREASE") {
    return percentageChange <= -rule.thresholdPercent;
  }

  // BOTH
  return Math.abs(percentageChange) >= rule.thresholdPercent;
}

/**
 * Returns active clinic member user IDs eligible to receive `PRICE_CHANGE`
 * notifications: active members whose effective permissions include BOTH
 * `notifications.read` and `materials.price.read`.
 *
 * Unauthorized receptionists (DESK without `materials.price.read`) are
 * strictly excluded so supplier prices never leak into their inbox.
 */
async function getEligiblePriceAlertRecipientIds(
  clinicId: string,
  tx: Prisma.TransactionClient
): Promise<string[]> {
  const memberships = await tx.clinicMembership.findMany({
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

  const recipients: string[] = [];

  for (const membership of memberships) {
    const effective = resolveEffectivePermissions(
      membership.role,
      membership.permissions
    );
    if (effective.has("notifications.read") && effective.has("materials.price.read")) {
      recipients.push(membership.userId);
    }
  }

  return recipients;
}

interface LockedMaterialRow {
  id: string;
  name: string;
  unit: MaterialUnit;
  archived_at: Date | null;
}

/**
 * Records an append-only supplier price observation in integer minor units,
 * compares it strictly against the most recent earlier observation for the
 * same `(clinic, material, supplier, currency)`, and transactionally creates
 * deduplicated `PRICE_CHANGE` notifications for eligible clinic staff when
 * the effective alert rule threshold is met.
 */
export async function recordPriceObservation(
  ctx: AuthContext,
  rawMaterialId: string,
  rawInput: unknown
): Promise<RecordPriceObservationResult> {
  if (!hasPermission(ctx, "materials.price.write")) {
    throw new ForbiddenError("You do not have permission to record supplier prices.");
  }

  const materialId = materialIdSchema.parse(rawMaterialId);
  const input = recordPriceObservationSchema.parse(rawInput);

  const observedDate = parseObservedDateOnly(input.observedAt);
  if (!observedDate) {
    throw new Error("Observed date validation failed unexpectedly.");
  }

  const observedDateIso = formatDateOnlyIso(observedDate);
  const currencyCode = (
    input.currencyCode ??
    ctx.activeClinic.defaultCurrency ??
    "EGP"
  ).toUpperCase();
  const quantityDecimal = new Prisma.Decimal(input.quantityPriced.toFixed(3));

  const result = await getSystemDb().$transaction(async (tx) => {
    // Lock the material row so concurrent price submissions serialize cleanly
    // and cannot race on prior-observation lookup or duplicate detection.
    const lockedRows = await tx.$queryRaw<LockedMaterialRow[]>`
      SELECT id, name, unit, archived_at
      FROM materials
      WHERE id = ${materialId} AND clinic_id = ${ctx.clinicId}
      FOR UPDATE
    `;

    const material = lockedRows[0];
    if (!material) {
      throw new NotFoundError("Material was not found.");
    }

    if (material.archived_at !== null) {
      throw new ConflictError(
        "Cannot record prices for an archived material.",
        "MATERIAL_ARCHIVED"
      );
    }

    const supplier = await tx.supplier.findFirst({
      where: {
        clinicId: ctx.clinicId,
        id: input.supplierId,
      },
      select: {
        id: true,
        name: true,
        archivedAt: true,
      },
    });

    if (!supplier) {
      throw new NotFoundError("Supplier was not found.");
    }

    if (supplier.archivedAt !== null) {
      throw new ConflictError(
        "Cannot record prices for an archived supplier.",
        "SUPPLIER_ARCHIVED"
      );
    }

    // Idempotent duplicate submission guard: if an identical observation was
    // already recorded for this clinic/material/supplier/currency/date/source,
    // return it without writing a duplicate row or duplicate alerts.
    const existingDuplicate = await tx.materialPriceObservation.findFirst({
      where: {
        clinicId: ctx.clinicId,
        materialId,
        supplierId: supplier.id,
        currencyCode,
        observedAt: observedDate,
        unitPriceMinor: input.unitPriceMinor,
        quantityPriced: quantityDecimal,
        unitPriced: input.unitPriced,
        sourceType: input.sourceType,
        sourceReference: input.sourceReference,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: {
        createdByMembership: {
          include: {
            user: { select: { displayName: true } },
          },
        },
      },
    });

    if (existingDuplicate) {
      const priorForExisting = await tx.materialPriceObservation.findFirst({
        where: {
          clinicId: ctx.clinicId,
          materialId,
          supplierId: supplier.id,
          currencyCode,
          id: { not: existingDuplicate.id },
          OR: [
            { observedAt: { lt: existingDuplicate.observedAt } },
            {
              observedAt: existingDuplicate.observedAt,
              createdAt: { lt: existingDuplicate.createdAt },
            },
          ],
        },
        orderBy: [{ observedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          unitPriceMinor: true,
          observedAt: true,
        },
      });

      const comparison = computePriceComparison(
        existingDuplicate.unitPriceMinor,
        priorForExisting
      );

      return {
        observation: {
          id: existingDuplicate.id,
          materialId: existingDuplicate.materialId,
          supplierId: existingDuplicate.supplierId,
          supplierName: supplier.name,
          unitPriceMinor: existingDuplicate.unitPriceMinor,
          currencyCode: existingDuplicate.currencyCode,
          quantityPriced: Number(existingDuplicate.quantityPriced),
          unitPriced: existingDuplicate.unitPriced,
          observedAt: formatDateOnlyIso(existingDuplicate.observedAt),
          observedAgeDays: computeObservedAgeDays(existingDuplicate.observedAt),
          sourceType: existingDuplicate.sourceType,
          sourceReference: existingDuplicate.sourceReference,
          notes: existingDuplicate.notes,
          createdByUserId: existingDuplicate.createdByUserId,
          createdByDisplayName: existingDuplicate.createdByMembership.user.displayName,
          createdAt: toIsoUtc(existingDuplicate.createdAt),
          comparison,
        },
        deduplicated: true,
        alertTriggered: false,
        alertsCreated: 0,
      };
    }

    // Find the most recent earlier observation for the exact same
    // (clinic, material, supplier, currency) tuple.
    const priorObservation = await tx.materialPriceObservation.findFirst({
      where: {
        clinicId: ctx.clinicId,
        materialId,
        supplierId: supplier.id,
        currencyCode,
        observedAt: { lte: observedDate },
      },
      orderBy: [{ observedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        unitPriceMinor: true,
        observedAt: true,
      },
    });

    const created = await tx.materialPriceObservation.create({
      data: {
        clinicId: ctx.clinicId,
        materialId,
        supplierId: supplier.id,
        unitPriceMinor: input.unitPriceMinor,
        currencyCode,
        quantityPriced: quantityDecimal,
        unitPriced: input.unitPriced,
        observedAt: observedDate,
        sourceType: input.sourceType,
        sourceReference: input.sourceReference,
        notes: input.notes ?? null,
        createdByUserId: ctx.userId,
      },
      include: {
        createdByMembership: {
          include: {
            user: { select: { displayName: true } },
          },
        },
      },
    });

    const comparison = computePriceComparison(created.unitPriceMinor, priorObservation);

    // Resolve effective alert rule: material-specific rule takes precedence
    // over clinic-wide default rule (`materialId IS NULL`).
    const candidateRules = await tx.materialPriceAlertRule.findMany({
      where: {
        clinicId: ctx.clinicId,
        OR: [{ materialId }, { materialId: null }],
      },
      select: {
        id: true,
        materialId: true,
        direction: true,
        thresholdPercent: true,
        enabled: true,
      },
    });

    const materialRule =
      candidateRules.find((r) => r.materialId === materialId) ?? null;
    const clinicDefaultRule = candidateRules.find((r) => r.materialId === null) ?? null;
    const effectiveRule = materialRule ?? clinicDefaultRule;

    const thresholdPercent = effectiveRule ? Number(effectiveRule.thresholdPercent) : 0;

    const alertTriggered = evaluatePriceAlertRule(
      effectiveRule
        ? {
            direction: effectiveRule.direction,
            thresholdPercent,
            enabled: effectiveRule.enabled,
          }
        : null,
      comparison?.percentageChange ?? null
    );

    let alertsCreated = 0;

    if (alertTriggered && effectiveRule && comparison) {
      const recipientIds = await getEligiblePriceAlertRecipientIds(ctx.clinicId, tx);

      if (recipientIds.length > 0) {
        const inserted = await tx.notification.createMany({
          data: recipientIds.map((recipientUserId) => ({
            clinicId: ctx.clinicId,
            recipientUserId,
            type: "PRICE_CHANGE",
            title: material.name,
            payload: {
              materialId: material.id,
              materialName: material.name,
              supplierId: supplier.id,
              supplierName: supplier.name,
              observationId: created.id,
              unitPriceMinor: created.unitPriceMinor,
              priorUnitPriceMinor: comparison.priorUnitPriceMinor,
              absoluteChangeMinor: comparison.absoluteChangeMinor,
              percentageChange: comparison.percentageChange,
              currencyCode: created.currencyCode,
              quantityPriced: Number(created.quantityPriced),
              unitPriced: created.unitPriced,
              observedAt: observedDateIso,
              sourceType: created.sourceType,
              sourceReference: created.sourceReference,
              ruleId: effectiveRule.id,
              direction: effectiveRule.direction,
              thresholdPercent,
            },
            relatedEntityType: "material_price_observation",
            relatedEntityId: created.id,
            dedupeKey: `price-change:${created.id}:${effectiveRule.id}:${recipientUserId}`,
            status: "OPEN",
          })),
          skipDuplicates: true,
        });
        alertsCreated = inserted.count;
      }
    }

    // Write audit log with zero raw supplier quotes/amounts or free notes.
    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "price_observation.recorded",
        entityType: "material_price_observation",
        entityId: created.id,
        metadata: {
          materialId: material.id,
          supplierId: supplier.id,
          currencyCode: created.currencyCode,
          sourceType: created.sourceType,
          observedAt: observedDateIso,
          alertTriggered,
          alertsCreated,
        },
      },
    });

    return {
      observation: {
        id: created.id,
        materialId: created.materialId,
        supplierId: created.supplierId,
        supplierName: supplier.name,
        unitPriceMinor: created.unitPriceMinor,
        currencyCode: created.currencyCode,
        quantityPriced: Number(created.quantityPriced),
        unitPriced: created.unitPriced,
        observedAt: observedDateIso,
        observedAgeDays: computeObservedAgeDays(created.observedAt),
        sourceType: created.sourceType,
        sourceReference: created.sourceReference,
        notes: created.notes,
        createdByUserId: created.createdByUserId,
        createdByDisplayName: created.createdByMembership.user.displayName,
        createdAt: toIsoUtc(created.createdAt),
        comparison,
      },
      deduplicated: false,
      alertTriggered,
      alertsCreated,
    };
  });

  logger.info(
    {
      clinicId: ctx.clinicId,
      materialId,
      supplierId: input.supplierId,
      observationId: result.observation.id,
      sourceType: input.sourceType,
      observedAt: observedDateIso,
      timezone: CLINIC_TIMEZONE,
      deduplicated: result.deduplicated,
      alertTriggered: result.alertTriggered,
      alertsCreated: result.alertsCreated,
    },
    "Supplier price observation processed"
  );

  return result;
}

/**
 * Lists chronological price observations for a clinic material, newest first,
 * along with the latest observation per `(supplier, currency)`.
 *
 * Strictly enforces:
 * - `materials.price.read` permission
 * - Per-supplier and per-currency comparison isolation (never across suppliers
 *   or currencies)
 * - Zero market averages, totals, or cross-supplier aggregates
 * - Mandatory observed date, age, and source metadata on every returned price
 */
export async function listMaterialPriceHistory(
  ctx: AuthContext,
  rawMaterialId: string,
  rawQuery: unknown
): Promise<ListMaterialPriceHistoryResult> {
  if (!hasPermission(ctx, "materials.price.read")) {
    throw new ForbiddenError("You do not have permission to view supplier prices.");
  }

  const materialId = materialIdSchema.parse(rawMaterialId);
  const query = listPriceObservationsQuerySchema.parse(rawQuery);
  const db = getSystemDb();

  const material = await db.material.findFirst({
    where: {
      clinicId: ctx.clinicId,
      id: materialId,
    },
    select: {
      id: true,
      name: true,
      unit: true,
      archivedAt: true,
    },
  });

  if (!material) {
    throw new NotFoundError("Material was not found.");
  }

  // Fetch observations ordered chronologically (oldest first) to compute
  // exact per-(supplier, currency) prior deltas in one pass, then reverse to
  // newest first for display.
  const allRows = await db.materialPriceObservation.findMany({
    where: {
      clinicId: ctx.clinicId,
      materialId,
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.currencyCode ? { currencyCode: query.currencyCode } : {}),
    },
    orderBy: [{ observedAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    include: {
      supplier: { select: { id: true, name: true } },
      createdByMembership: {
        include: {
          user: { select: { displayName: true } },
        },
      },
    },
  });

  const referenceNow = nowUtc();
  const priorByKey = new Map<string, PriorObservationSnapshot>();
  const enrichedAsc: PriceObservationDto[] = [];

  for (const row of allRows) {
    const groupKey = `${row.supplierId}:${row.currencyCode}`;
    const prior = priorByKey.get(groupKey) ?? null;
    const comparison = computePriceComparison(row.unitPriceMinor, prior);

    enrichedAsc.push({
      id: row.id,
      materialId: row.materialId,
      supplierId: row.supplierId,
      supplierName: row.supplier.name,
      unitPriceMinor: row.unitPriceMinor,
      currencyCode: row.currencyCode,
      quantityPriced: Number(row.quantityPriced),
      unitPriced: row.unitPriced,
      observedAt: formatDateOnlyIso(row.observedAt),
      observedAgeDays: computeObservedAgeDays(row.observedAt, referenceNow),
      sourceType: row.sourceType,
      sourceReference: row.sourceReference,
      notes: row.notes,
      createdByUserId: row.createdByUserId,
      createdByDisplayName: row.createdByMembership.user.displayName,
      createdAt: toIsoUtc(row.createdAt),
      comparison,
    });

    priorByKey.set(groupKey, {
      id: row.id,
      unitPriceMinor: row.unitPriceMinor,
      observedAt: row.observedAt,
    });
  }

  // Newest first (`observedAt DESC, createdAt DESC, id DESC`).
  const newestFirst = [...enrichedAsc].reverse();

  // Extract strictly one latest observation per `(supplierId, currencyCode)`.
  const latestMap = new Map<string, LatestSupplierPriceDto>();
  for (const obs of newestFirst) {
    const key = `${obs.supplierId}:${obs.currencyCode}`;
    if (!latestMap.has(key)) {
      latestMap.set(key, {
        supplierId: obs.supplierId,
        supplierName: obs.supplierName,
        currencyCode: obs.currencyCode,
        observation: obs,
      });
    }
  }

  const totalCount = newestFirst.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / query.pageSize));
  const start = (query.page - 1) * query.pageSize;
  const pagedItems = newestFirst.slice(start, start + query.pageSize);

  return {
    material: {
      id: material.id,
      name: material.name,
      unit: material.unit,
      archivedAt: material.archivedAt ? toIsoUtc(material.archivedAt) : null,
    },
    latestBySupplier: Array.from(latestMap.values()),
    items: pagedItems,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalCount,
      totalPages,
    },
  };
}
