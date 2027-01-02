import { PriceAlertDirection, Prisma } from "@prisma/client";
import { z } from "zod";
import { hasPermission } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { ForbiddenError, NotFoundError } from "@/server/lib/errors";
import { toIsoUtc } from "@/server/lib/time";
import { materialIdSchema } from "@/server/services/material.service";

/**
 * Validated UUID schema for price alert rule route parameters.
 */
export const priceAlertRuleIdSchema = z.string().uuid("Invalid price alert rule ID.");

/**
 * Input schema for creating or updating a clinic-wide default (`materialId: null`)
 * or per-material override price alert rule (`PUT /api/materials/price-alert-rules`).
 */
export const upsertPriceAlertRuleSchema = z.object({
  materialId: materialIdSchema.nullable().optional().default(null),
  direction: z.nativeEnum(PriceAlertDirection).default("INCREASE"),
  thresholdPercent: z
    .number()
    .finite("Threshold percent must be a valid number.")
    .gt(0, "Threshold percent must be greater than zero.")
    .max(999.99, "Threshold percent must be 999.99 or less."),
  enabled: z.boolean().default(true),
});

export type UpsertPriceAlertRuleInput = z.infer<typeof upsertPriceAlertRuleSchema>;

export interface PriceAlertRuleDto {
  id: string;
  materialId: string | null;
  materialName: string | null;
  direction: PriceAlertDirection;
  thresholdPercent: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ListPriceAlertRulesResult {
  clinicDefault: PriceAlertRuleDto | null;
  materialOverrides: PriceAlertRuleDto[];
}

function serializeRule(row: {
  id: string;
  materialId: string | null;
  material?: { name: string } | null;
  direction: PriceAlertDirection;
  thresholdPercent: Prisma.Decimal;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}): PriceAlertRuleDto {
  return {
    id: row.id,
    materialId: row.materialId,
    materialName: row.material?.name ?? null,
    direction: row.direction,
    thresholdPercent: Number(row.thresholdPercent),
    enabled: row.enabled,
    createdAt: toIsoUtc(row.createdAt),
    updatedAt: toIsoUtc(row.updatedAt),
  };
}

/**
 * Lists the clinic's default price alert rule and all per-material override
 * rules (`GET /api/materials/price-alert-rules`).
 */
export async function listPriceAlertRules(
  ctx: AuthContext
): Promise<ListPriceAlertRulesResult> {
  if (!hasPermission(ctx, "materials.price.read")) {
    throw new ForbiddenError("You do not have permission to view price alert rules.");
  }

  const db = getSystemDb();
  const rows = await db.materialPriceAlertRule.findMany({
    where: { clinicId: ctx.clinicId },
    include: {
      material: { select: { name: true } },
    },
    orderBy: [{ createdAt: "asc" }],
  });

  let clinicDefault: PriceAlertRuleDto | null = null;
  const materialOverrides: PriceAlertRuleDto[] = [];

  for (const row of rows) {
    const dto = serializeRule(row);
    if (row.materialId === null) {
      clinicDefault = dto;
    } else {
      materialOverrides.push(dto);
    }
  }

  materialOverrides.sort((a, b) =>
    (a.materialName ?? "").localeCompare(b.materialName ?? "")
  );

  return {
    clinicDefault,
    materialOverrides,
  };
}

/**
 * Creates or updates a clinic-wide default (`materialId: null`) or per-material
 * price alert rule inside a transaction.
 *
 * Because uniqueness is enforced by two SQL partial unique indexes
 * (`WHERE material_id IS NULL` and `WHERE material_id IS NOT NULL`), we locate
 * any existing rule with `findFirst` and update or create accordingly.
 */
export async function upsertPriceAlertRule(
  ctx: AuthContext,
  rawInput: unknown
): Promise<PriceAlertRuleDto> {
  if (!hasPermission(ctx, "materials.alerts.manage")) {
    throw new ForbiddenError("You do not have permission to manage price alert rules.");
  }

  const input = upsertPriceAlertRuleSchema.parse(rawInput);
  const thresholdDecimal = new Prisma.Decimal(input.thresholdPercent.toFixed(2));

  return getSystemDb().$transaction(async (tx) => {
    if (input.materialId !== null) {
      const material = await tx.material.findFirst({
        where: {
          clinicId: ctx.clinicId,
          id: input.materialId,
        },
        select: { id: true },
      });

      if (!material) {
        throw new NotFoundError("Material was not found.");
      }
    }

    const existing = await tx.materialPriceAlertRule.findFirst({
      where: {
        clinicId: ctx.clinicId,
        materialId: input.materialId,
      },
      select: { id: true },
    });

    const saved = existing
      ? await tx.materialPriceAlertRule.update({
          where: { id: existing.id },
          data: {
            direction: input.direction,
            thresholdPercent: thresholdDecimal,
            enabled: input.enabled,
          },
          include: {
            material: { select: { name: true } },
          },
        })
      : await tx.materialPriceAlertRule.create({
          data: {
            clinicId: ctx.clinicId,
            materialId: input.materialId,
            direction: input.direction,
            thresholdPercent: thresholdDecimal,
            enabled: input.enabled,
          },
          include: {
            material: { select: { name: true } },
          },
        });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: existing ? "price_alert_rule.updated" : "price_alert_rule.created",
        entityType: "material_price_alert_rule",
        entityId: saved.id,
        metadata: {
          materialId: saved.materialId,
          direction: saved.direction,
          thresholdPercent: Number(saved.thresholdPercent),
          enabled: saved.enabled,
        },
      },
    });

    return serializeRule(saved);
  });
}

/**
 * Deletes a clinic price alert rule (`DELETE /api/materials/price-alert-rules/[ruleId]`).
 */
export async function deletePriceAlertRule(
  ctx: AuthContext,
  rawRuleId: string
): Promise<{ deleted: true; id: string }> {
  if (!hasPermission(ctx, "materials.alerts.manage")) {
    throw new ForbiddenError("You do not have permission to manage price alert rules.");
  }

  const ruleId = priceAlertRuleIdSchema.parse(rawRuleId);

  return getSystemDb().$transaction(async (tx) => {
    const existing = await tx.materialPriceAlertRule.findFirst({
      where: {
        clinicId: ctx.clinicId,
        id: ruleId,
      },
      select: {
        id: true,
        materialId: true,
      },
    });

    if (!existing) {
      throw new NotFoundError("Price alert rule was not found.");
    }

    await tx.materialPriceAlertRule.delete({
      where: { id: existing.id },
    });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "price_alert_rule.deleted",
        entityType: "material_price_alert_rule",
        entityId: existing.id,
        metadata: {
          materialId: existing.materialId,
        },
      },
    });

    return { deleted: true, id: existing.id };
  });
}
