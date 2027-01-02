import type { MaterialUnit, Prisma } from "@prisma/client";
import { resolveEffectivePermissions } from "@/server/auth/permissions";
import { getSystemDb } from "@/server/db/prisma";

/**
 * Prisma transaction client type derived from the system database client so
 * both tenant-scoped and row-locked transactions can share alert helpers.
 */
export type StockAlertTx = Prisma.TransactionClient;

/**
 * Returns active clinic member user IDs who should receive low-stock alerts:
 * every active OWNER, OPERATOR, or DESK member whose effective permissions
 * include both `notifications.read` and (`OWNER`/`OPERATOR` or `materials.read`).
 */
export async function getEligibleLowStockRecipientIds(
  clinicId: string,
  tx?: StockAlertTx
): Promise<string[]> {
  const db = tx ?? getSystemDb();
  const memberships = await db.clinicMembership.findMany({
    where: {
      clinicId,
      active: true,
      user: {
        status: "ACTIVE",
      },
    },
    select: {
      userId: true,
      role: true,
      permissions: true,
    },
  });

  const recipientIds: string[] = [];

  for (const membership of memberships) {
    const effective = resolveEffectivePermissions(
      membership.role,
      membership.permissions
    );
    const hasNotificationRead = effective.has("notifications.read");
    const isEligibleForMaterials =
      membership.role === "OWNER" ||
      membership.role === "OPERATOR" ||
      effective.has("materials.read");

    if (hasNotificationRead && isEligibleForMaterials) {
      recipientIds.push(membership.userId);
    }
  }

  return recipientIds;
}

/**
 * Returns active OWNER and OPERATOR user IDs for one-time 7-day escalations.
 */
export async function getOwnerAndOperatorRecipientIds(
  clinicId: string,
  tx?: StockAlertTx
): Promise<string[]> {
  const db = tx ?? getSystemDb();
  const memberships = await db.clinicMembership.findMany({
    where: {
      clinicId,
      active: true,
      role: { in: ["OWNER", "OPERATOR"] },
      user: {
        status: "ACTIVE",
      },
    },
    select: {
      userId: true,
    },
  });

  return memberships.map((m) => m.userId);
}

export interface CreateLowStockAlertParams {
  clinicId: string;
  materialId: string;
  materialName: string;
  unit: MaterialUnit;
  onHandQuantity: number;
  effectiveThreshold: number;
  triggerId: string;
}

/**
 * Creates at most one OPEN `LOW_STOCK` notification per eligible clinic
 * recipient inside the active transaction. Deduplication is enforced by both
 * crossing detection and PostgreSQL's `notifications_open_low_stock_key`
 * partial unique index via `skipDuplicates: true` (`ON CONFLICT DO NOTHING`).
 */
export async function createLowStockAlertsTx(
  tx: StockAlertTx,
  params: CreateLowStockAlertParams
): Promise<number> {
  const recipientIds = await getEligibleLowStockRecipientIds(params.clinicId, tx);

  if (recipientIds.length === 0) {
    return 0;
  }

  const rows: Prisma.NotificationCreateManyInput[] = recipientIds.map(
    (recipientUserId) => ({
      clinicId: params.clinicId,
      recipientUserId,
      type: "LOW_STOCK",
      title: params.materialName,
      payload: {
        materialId: params.materialId,
        materialName: params.materialName,
        unit: params.unit,
        onHandQuantity: params.onHandQuantity,
        effectiveThreshold: params.effectiveThreshold,
        triggerId: params.triggerId,
      },
      relatedEntityType: "material",
      relatedEntityId: params.materialId,
      dedupeKey: `low-stock:${params.materialId}:${params.triggerId}:${recipientUserId}`,
      status: "OPEN",
    })
  );

  const result = await tx.notification.createMany({
    data: rows,
    skipDuplicates: true,
  });

  return result.count;
}

/**
 * Atomically marks all OPEN `LOW_STOCK` notifications for a material as
 * `RESOLVED` (called when stock recovers to >= threshold or when a material
 * is archived).
 */
export async function resolveOpenLowStockAlertsTx(
  tx: StockAlertTx,
  clinicId: string,
  materialId: string
): Promise<number> {
  const result = await tx.notification.updateMany({
    where: {
      clinicId,
      type: "LOW_STOCK",
      relatedEntityType: "material",
      relatedEntityId: materialId,
      status: "OPEN",
    },
    data: {
      status: "RESOLVED",
    },
  });

  return result.count;
}
