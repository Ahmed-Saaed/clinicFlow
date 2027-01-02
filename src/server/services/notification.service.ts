import { NotificationStatus, NotificationType, type Prisma } from "@prisma/client";
import { z } from "zod";
import { hasPermission } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { getTenantDb } from "@/server/db/tenant";
import { ConflictError, ForbiddenError, NotFoundError } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { formatInCairo, nowUtc, toIsoUtc } from "@/server/lib/time";
import {
  getEligibleLowStockRecipientIds,
  getOwnerAndOperatorRecipientIds,
} from "@/server/services/stock-alerts.internal";

export const notificationIdSchema = z.string().uuid("Invalid notification ID.");

export const listNotificationsQuerySchema = z.object({
  status: z.nativeEnum(NotificationStatus).optional(),
  type: z.nativeEnum(NotificationType).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  payload: Record<string, unknown>;
  relatedEntityType: string;
  relatedEntityId: string;
  status: NotificationStatus;
  escalatedAt: string | null;
  readAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedByUserId: string | null;
  createdAt: string;
}

export interface ListNotificationsResult {
  items: NotificationDto[];
  unreadCount: number;
  openLowStockCount: number;
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
}

export interface AcknowledgeNotificationResult {
  id: string;
  status: "ACKNOWLEDGED";
  acknowledgedAt: string;
  acknowledgedByUserId: string;
  acknowledgedCount: number;
}

function serializeNotification(row: {
  id: string;
  type: NotificationType;
  title: string;
  payload: Prisma.JsonValue;
  relatedEntityType: string;
  relatedEntityId: string;
  status: NotificationStatus;
  escalatedAt: Date | null;
  readAt: Date | null;
  acknowledgedAt: Date | null;
  acknowledgedByUserId: string | null;
  createdAt: Date;
}): NotificationDto {
  const payloadObj =
    row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {};

  return {
    id: row.id,
    type: row.type,
    title: row.title,
    payload: payloadObj,
    relatedEntityType: row.relatedEntityType,
    relatedEntityId: row.relatedEntityId,
    status: row.status,
    escalatedAt: row.escalatedAt ? toIsoUtc(row.escalatedAt) : null,
    readAt: row.readAt ? toIsoUtc(row.readAt) : null,
    acknowledgedAt: row.acknowledgedAt ? toIsoUtc(row.acknowledgedAt) : null,
    acknowledgedByUserId: row.acknowledgedByUserId,
    createdAt: toIsoUtc(row.createdAt),
  };
}

/**
 * Lists paginated clinic-scoped notifications for the signed-in user along
 * with unread and open low-stock badge counts (`GET /api/notifications`).
 */
export async function listNotifications(
  ctx: AuthContext,
  rawQuery: unknown
): Promise<ListNotificationsResult> {
  const query = listNotificationsQuerySchema.parse(rawQuery);
  const db = getTenantDb(ctx);

  const where: Prisma.NotificationWhereInput = {
    recipientUserId: ctx.userId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.type ? { type: query.type } : {}),
  };

  const [totalCount, rows, unreadCount, openLowStockCount] = await Promise.all([
    db.notification.count({ where }),
    db.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    db.notification.count({
      where: {
        recipientUserId: ctx.userId,
        readAt: null,
      },
    }),
    db.notification.count({
      where: {
        recipientUserId: ctx.userId,
        type: { in: ["LOW_STOCK", "LOW_STOCK_ESCALATION"] },
        status: "OPEN",
      },
    }),
  ]);

  return {
    items: rows.map(serializeNotification),
    unreadCount,
    openLowStockCount,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)),
    },
  };
}

/**
 * Marks a notification belonging to the signed-in user as read
 * (`POST /api/notifications/[notificationId]/read`).
 */
export async function markNotificationRead(
  ctx: AuthContext,
  rawNotificationId: string
): Promise<NotificationDto> {
  const notificationId = notificationIdSchema.parse(rawNotificationId);
  const db = getTenantDb(ctx);

  const existing = await db.notification.findFirst({
    where: {
      id: notificationId,
      recipientUserId: ctx.userId,
    },
  });

  if (!existing) {
    throw new NotFoundError("Notification was not found.");
  }

  if (existing.readAt !== null) {
    return serializeNotification(existing);
  }

  const updated = await db.notification.update({
    where: { id: existing.id },
    data: { readAt: nowUtc() },
  });

  return serializeNotification(updated);
}

/**
 * Atomically acknowledges all OPEN notifications for the same
 * `(clinicId, relatedEntityType, relatedEntityId)` alert cycle and writes
 * one `notification.acknowledged` audit log entry. Re-acknowledging an already
 * acknowledged notification returns idempotently with zero extra audit rows.
 */
export async function acknowledgeNotification(
  ctx: AuthContext,
  rawNotificationId: string
): Promise<AcknowledgeNotificationResult> {
  const canAcknowledge =
    hasPermission(ctx, "materials.alerts.manage") ||
    hasPermission(ctx, "notifications.manage");

  if (!canAcknowledge) {
    throw new ForbiddenError("You do not have permission to acknowledge alerts.");
  }

  const notificationId = notificationIdSchema.parse(rawNotificationId);

  return getSystemDb().$transaction(async (tx) => {
    const existing = await tx.notification.findFirst({
      where: {
        id: notificationId,
        clinicId: ctx.clinicId,
      },
    });

    if (!existing) {
      throw new NotFoundError("Notification was not found.");
    }

    if (existing.status === "RESOLVED") {
      throw new ConflictError(
        "This alert is already resolved.",
        "NOTIFICATION_ALREADY_RESOLVED"
      );
    }

    if (existing.status === "ACKNOWLEDGED") {
      return {
        id: existing.id,
        status: "ACKNOWLEDGED",
        acknowledgedAt: toIsoUtc(existing.acknowledgedAt ?? nowUtc()),
        acknowledgedByUserId: existing.acknowledgedByUserId ?? ctx.userId,
        acknowledgedCount: 0,
      };
    }

    const acknowledgedAt = nowUtc();

    const updated = await tx.notification.updateMany({
      where: {
        clinicId: ctx.clinicId,
        type: existing.type,
        relatedEntityType: existing.relatedEntityType,
        relatedEntityId: existing.relatedEntityId,
        status: "OPEN",
      },
      data: {
        status: "ACKNOWLEDGED",
        acknowledgedAt,
        acknowledgedByUserId: ctx.userId,
      },
    });

    if (updated.count > 0) {
      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "notification.acknowledged",
          entityType: "notification",
          entityId: existing.id,
          metadata: {
            notificationType: existing.type,
            relatedEntityType: existing.relatedEntityType,
            relatedEntityId: existing.relatedEntityId,
            acknowledgedCount: updated.count,
          },
        },
      });
    }

    return {
      id: existing.id,
      status: "ACKNOWLEDGED",
      acknowledgedAt: toIsoUtc(acknowledgedAt),
      acknowledgedByUserId: ctx.userId,
      acknowledgedCount: updated.count,
    };
  });
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface LowStockEscalationJobResult {
  checkedMaterials: number;
  escalatedMaterials: number;
  createdEscalations: number;
}

/**
 * Finds materials with OPEN `LOW_STOCK` notifications older than 7 days
 * (`escalatedAt IS NULL`), atomically stamps `escalatedAt = now`, and creates
 * one `LOW_STOCK_ESCALATION` notification per active OWNER/OPERATOR.
 */
export async function runLowStockEscalationJob(options?: {
  now?: Date;
  clinicId?: string;
}): Promise<LowStockEscalationJobResult> {
  const now = options?.now ?? nowUtc();
  const cutoff = new Date(now.getTime() - SEVEN_DAYS_MS);
  const db = getSystemDb();

  const staleOpenRows = await db.notification.findMany({
    where: {
      ...(options?.clinicId ? { clinicId: options.clinicId } : {}),
      type: "LOW_STOCK",
      relatedEntityType: "material",
      status: "OPEN",
      escalatedAt: null,
      createdAt: { lte: cutoff },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      clinicId: true,
      relatedEntityId: true,
    },
  });

  // Group by (clinicId, materialId) keeping the earliest row as the anchor ID.
  const groups = new Map<
    string,
    { clinicId: string; materialId: string; anchorNotificationId: string }
  >();

  for (const row of staleOpenRows) {
    const key = `${row.clinicId}:${row.relatedEntityId}`;
    if (!groups.has(key)) {
      groups.set(key, {
        clinicId: row.clinicId,
        materialId: row.relatedEntityId,
        anchorNotificationId: row.id,
      });
    }
  }

  let escalatedMaterials = 0;
  let createdEscalations = 0;

  for (const group of groups.values()) {
    const createdForMaterial = await db.$transaction(async (tx) => {
      // Atomically claim the escalation by stamping escalatedAt only if still null.
      const stamped = await tx.notification.updateMany({
        where: {
          clinicId: group.clinicId,
          type: "LOW_STOCK",
          relatedEntityType: "material",
          relatedEntityId: group.materialId,
          status: "OPEN",
          escalatedAt: null,
        },
        data: {
          escalatedAt: now,
        },
      });

      if (stamped.count === 0) {
        return 0;
      }

      const [material, clinic, ownerIds] = await Promise.all([
        tx.material.findFirst({
          where: {
            clinicId: group.clinicId,
            id: group.materialId,
            archivedAt: null,
          },
          select: {
            id: true,
            name: true,
            unit: true,
            onHandQuantity: true,
            lowStockThreshold: true,
          },
        }),
        tx.clinic.findUnique({
          where: { id: group.clinicId },
          select: { defaultLowStockThreshold: true },
        }),
        getOwnerAndOperatorRecipientIds(group.clinicId, tx),
      ]);

      if (!material || !clinic || ownerIds.length === 0) {
        return 0;
      }

      const effectiveThreshold =
        material.lowStockThreshold ?? clinic.defaultLowStockThreshold;

      const inserted = await tx.notification.createMany({
        data: ownerIds.map((recipientUserId) => ({
          clinicId: group.clinicId,
          recipientUserId,
          type: "LOW_STOCK_ESCALATION",
          title: material.name,
          payload: {
            materialId: material.id,
            materialName: material.name,
            unit: material.unit,
            onHandQuantity: material.onHandQuantity,
            effectiveThreshold,
            anchorNotificationId: group.anchorNotificationId,
          },
          relatedEntityType: "material",
          relatedEntityId: material.id,
          dedupeKey: `low-stock-escalation:${material.id}:${group.anchorNotificationId}:${recipientUserId}`,
          status: "OPEN",
        })),
        skipDuplicates: true,
      });

      await tx.auditLog.create({
        data: {
          clinicId: group.clinicId,
          actorUserId: null,
          actorSource: "JOB",
          action: "notification.low_stock_escalated",
          entityType: "material",
          entityId: material.id,
          metadata: {
            anchorNotificationId: group.anchorNotificationId,
            escalatedRecipientCount: inserted.count,
          },
        },
      });

      return inserted.count;
    });

    if (createdForMaterial > 0) {
      escalatedMaterials += 1;
      createdEscalations += createdForMaterial;
    }
  }

  logger.info(
    {
      checkedMaterials: groups.size,
      escalatedMaterials,
      createdEscalations,
      clinicId: options?.clinicId,
    },
    "Low-stock 7-day escalation job completed"
  );

  return {
    checkedMaterials: groups.size,
    escalatedMaterials,
    createdEscalations,
  };
}

export interface DailyLowStockDigestJobResult {
  dateCairo: string;
  checkedClinics: number;
  clinicsWithLowStock: number;
  createdDigests: number;
}

/**
 * Issues at most one daily below-threshold digest notification per eligible
 * clinic recipient per Cairo date, resolving prior days' open digests first.
 */
export async function runDailyLowStockDigestJob(options?: {
  now?: Date;
  clinicId?: string;
}): Promise<DailyLowStockDigestJobResult> {
  const now = options?.now ?? nowUtc();
  const dateCairo = formatInCairo(now, "yyyy-MM-dd");
  const db = getSystemDb();

  const clinics = await db.clinic.findMany({
    where: options?.clinicId ? { id: options.clinicId } : undefined,
    select: {
      id: true,
      defaultLowStockThreshold: true,
    },
  });

  let clinicsWithLowStock = 0;
  let createdDigests = 0;

  for (const clinic of clinics) {
    const activeMaterials = await db.material.findMany({
      where: {
        clinicId: clinic.id,
        archivedAt: null,
      },
      orderBy: [{ onHandQuantity: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        unit: true,
        onHandQuantity: true,
        lowStockThreshold: true,
      },
    });

    const belowThreshold = activeMaterials.filter((material) => {
      const effective = material.lowStockThreshold ?? clinic.defaultLowStockThreshold;
      return material.onHandQuantity < effective;
    });

    if (belowThreshold.length === 0) {
      continue;
    }

    clinicsWithLowStock += 1;

    const recipientIds = await getEligibleLowStockRecipientIds(clinic.id);
    if (recipientIds.length === 0) {
      continue;
    }

    const todayPrefix = `low-stock-digest:${dateCairo}:`;

    const insertedCount = await db.$transaction(async (tx) => {
      // Resolve any prior days' open digest notifications for eligible recipients.
      await tx.notification.updateMany({
        where: {
          clinicId: clinic.id,
          type: "LOW_STOCK",
          relatedEntityType: "clinic_stock_digest",
          status: "OPEN",
          recipientUserId: { in: recipientIds },
          NOT: {
            dedupeKey: { startsWith: todayPrefix },
          },
        },
        data: {
          status: "RESOLVED",
        },
      });

      const inserted = await tx.notification.createMany({
        data: recipientIds.map((recipientUserId) => ({
          clinicId: clinic.id,
          recipientUserId,
          type: "LOW_STOCK",
          title: `Daily low-stock digest (${dateCairo})`,
          payload: {
            dateCairo,
            lowStockCount: belowThreshold.length,
            materialIds: belowThreshold.map((m) => m.id),
            items: belowThreshold.slice(0, 10).map((m) => ({
              materialId: m.id,
              materialName: m.name,
              unit: m.unit,
              onHandQuantity: m.onHandQuantity,
              effectiveThreshold:
                m.lowStockThreshold ?? clinic.defaultLowStockThreshold,
            })),
          },
          relatedEntityType: "clinic_stock_digest",
          relatedEntityId: clinic.id,
          dedupeKey: `${todayPrefix}${recipientUserId}`,
          status: "OPEN",
        })),
        skipDuplicates: true,
      });

      return inserted.count;
    });

    createdDigests += insertedCount;
  }

  logger.info(
    {
      dateCairo,
      checkedClinics: clinics.length,
      clinicsWithLowStock,
      createdDigests,
      clinicId: options?.clinicId,
    },
    "Daily low-stock digest job completed"
  );

  return {
    dateCairo,
    checkedClinics: clinics.length,
    clinicsWithLowStock,
    createdDigests,
  };
}
