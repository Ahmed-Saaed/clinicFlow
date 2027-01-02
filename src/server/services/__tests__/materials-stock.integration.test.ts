import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveEffectivePermissions } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/lib/errors";
import {
  archiveMaterial,
  createMaterial,
  deleteMaterial,
  getMaterialById,
  listMaterials,
  restoreMaterial,
  updateMaterial,
} from "@/server/services/material.service";
import {
  acknowledgeNotification,
  listNotifications,
  markNotificationRead,
  runDailyLowStockDigestJob,
  runLowStockEscalationJob,
} from "@/server/services/notification.service";
import {
  listStockMovements,
  recordStockMovement,
  runStockProjectionDriftCheck,
} from "@/server/services/stock-ledger.service";
import {
  archiveSupplier,
  createSupplier,
  deleteSupplier,
  listSuppliers,
  restoreSupplier,
  updateSupplier,
} from "@/server/services/supplier.service";

const hasDatabase = Boolean(process.env.DATABASE_URL);

function buildAuthContext(params: {
  clinicId: string;
  userId: string;
  membershipId: string;
  role: "OWNER" | "DESK" | "OPERATOR";
  extraPermissions?: string[];
  allowNegativeStock?: boolean;
  defaultLowStockThreshold?: number;
}): AuthContext {
  const effectivePermissions = resolveEffectivePermissions(
    params.role,
    params.extraPermissions ?? []
  );

  return {
    clinicId: params.clinicId,
    userId: params.userId,
    role: params.role,
    sessionId: randomUUID(),
    membershipId: params.membershipId,
    effectivePermissions,
    user: {
      id: params.userId,
      email: `user-${params.userId.slice(0, 8)}@clinicflow.example`,
      displayName: `Test ${params.role}`,
      image: null,
    },
    activeClinic: {
      id: params.clinicId,
      name: "Test Clinic",
      slug: `clinic-${params.clinicId.slice(0, 8)}`,
      defaultLocale: "AR",
      timezone: "Africa/Cairo",
      defaultCurrency: "EGP",
      reminderSendHour: 18,
      allowNegativeStock: params.allowNegativeStock ?? false,
      defaultLowStockThreshold: params.defaultLowStockThreshold ?? 5,
      isDemo: false,
    },
    availableClinics: [],
  };
}

describe.skipIf(!hasDatabase)(
  "Spec 0008 integration tests: materials, suppliers, stock ledger & alerts",
  () => {
    const db = getSystemDb();

    const clinicAId = randomUUID();
    const clinicBId = randomUUID();
    const ownerAId = randomUUID();
    const deskAId = randomUUID();
    const ownerBId = randomUUID();
    const ownerAMembershipId = randomUUID();
    const deskAMembershipId = randomUUID();
    const ownerBMembershipId = randomUUID();

    let ownerACtx: AuthContext;
    let deskACtx: AuthContext;
    let ownerBCtx: AuthContext;

    beforeAll(async () => {
      await db.clinic.createMany({
        data: [
          {
            id: clinicAId,
            name: "Clinic A Stock Test",
            slug: `clinic-a-stock-${clinicAId.slice(0, 8)}`,
            allowNegativeStock: false,
            defaultLowStockThreshold: 5,
          },
          {
            id: clinicBId,
            name: "Clinic B Stock Test",
            slug: `clinic-b-stock-${clinicBId.slice(0, 8)}`,
            allowNegativeStock: false,
            defaultLowStockThreshold: 5,
          },
        ],
      });

      await db.user.createMany({
        data: [
          {
            id: ownerAId,
            email: `owner-a-${ownerAId.slice(0, 8)}@clinicflow.example`,
            displayName: "Owner A",
          },
          {
            id: deskAId,
            email: `desk-a-${deskAId.slice(0, 8)}@clinicflow.example`,
            displayName: "Desk A",
          },
          {
            id: ownerBId,
            email: `owner-b-${ownerBId.slice(0, 8)}@clinicflow.example`,
            displayName: "Owner B",
          },
        ],
      });

      await db.clinicMembership.createMany({
        data: [
          {
            id: ownerAMembershipId,
            clinicId: clinicAId,
            userId: ownerAId,
            role: "OWNER",
          },
          {
            id: deskAMembershipId,
            clinicId: clinicAId,
            userId: deskAId,
            role: "DESK",
          },
          {
            id: ownerBMembershipId,
            clinicId: clinicBId,
            userId: ownerBId,
            role: "OWNER",
          },
        ],
      });

      ownerACtx = buildAuthContext({
        clinicId: clinicAId,
        userId: ownerAId,
        membershipId: ownerAMembershipId,
        role: "OWNER",
      });
      deskACtx = buildAuthContext({
        clinicId: clinicAId,
        userId: deskAId,
        membershipId: deskAMembershipId,
        role: "DESK",
      });
      ownerBCtx = buildAuthContext({
        clinicId: clinicBId,
        userId: ownerBId,
        membershipId: ownerBMembershipId,
        role: "OWNER",
      });
    });

    afterAll(async () => {
      const clinicIds = [clinicAId, clinicBId];
      await db.auditLog.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await db.notification.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.stockMovement.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.materialPriceObservation.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.materialPriceAlertRule.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.material.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await db.supplier.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await db.clinicMembership.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await db.user.deleteMany({
        where: { id: { in: [ownerAId, deskAId, ownerBId] } },
      });
      await db.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    });

    it("AC-1 & AC-2: manages materials and suppliers, guards active uniqueness and history deletes, and logs zero PII", async () => {
      const created = await createMaterial(ownerACtx, {
        name: "Nitrile Gloves M",
        unit: "BOX",
        category: "Consumables",
        lowStockThreshold: 5,
      });
      expect(created.onHandQuantity).toBe(0);
      expect(created.effectiveThreshold).toBe(5);
      expect(created.isLowStock).toBe(true);

      // Duplicate active name -> 409 Conflict
      await expect(
        createMaterial(ownerACtx, {
          name: "Nitrile Gloves M",
          unit: "BOX",
        })
      ).rejects.toThrow(ConflictError);

      // Direct onHandQuantity overwrite on PATCH is rejected
      await expect(
        updateMaterial(ownerACtx, created.id, {
          name: "Nitrile Gloves M",
          onHandQuantity: 99,
        })
      ).rejects.toThrow();

      // Clean material with no history can be deleted
      const tempMat = await createMaterial(ownerACtx, {
        name: "Temp Gauze",
        unit: "PIECE",
      });
      const deleted = await deleteMaterial(ownerACtx, tempMat.id);
      expect(deleted.deleted).toBe(true);

      // Supplier CRUD + E.164 normalization + zero PII in AuditLog
      const supplier = await createSupplier(ownerACtx, {
        name: "Delta Medical",
        phone: "01001234567",
        notes: "Delivers Sundays",
      });
      expect(supplier.phoneE164).toBe("+201001234567");

      const updatedSupplier = await updateSupplier(ownerACtx, supplier.id, {
        notes: "Delivers Mondays",
      });
      expect(updatedSupplier.notes).toBe("Delivers Mondays");

      const supplierList = await listSuppliers(ownerACtx, { q: "Delta" });
      expect(supplierList.items.some((s) => s.id === supplier.id)).toBe(true);

      const archivedSupplier = await archiveSupplier(ownerACtx, supplier.id);
      expect(archivedSupplier.archivedAt).not.toBeNull();

      const restoredSupplier = await restoreSupplier(ownerACtx, supplier.id);
      expect(restoredSupplier.archivedAt).toBeNull();

      // Verify supplier audit logs contain zero phone or supplier name
      const supplierLogs = await db.auditLog.findMany({
        where: { clinicId: clinicAId, entityId: supplier.id },
      });
      expect(supplierLogs.length).toBeGreaterThanOrEqual(4);
      for (const log of supplierLogs) {
        const serialized = JSON.stringify(log.metadata);
        expect(serialized).not.toContain("+201001234567");
        expect(serialized).not.toContain("Delta Medical");
      }

      // Cross-clinic isolation: Clinic B cannot read Clinic A's material
      await expect(getMaterialById(ownerBCtx, created.id)).rejects.toThrow(
        NotFoundError
      );

      // Delete supplier with no price history succeeds
      const deletedSup = await deleteSupplier(ownerACtx, supplier.id);
      expect(deletedSup.deleted).toBe(true);
    });

    it("AC-3, AC-4 & AC-5: enforces row-locked ledger, negative stock guard, crossing alerts, idempotent acknowledge, recovery, and archive guard", async () => {
      const material = await createMaterial(ownerACtx, {
        name: "Composite Resin A2",
        unit: "PIECE",
        lowStockThreshold: 5,
      });

      // PURCHASE_IN +10 -> healthy (10 >= 5)
      const purchase = await recordStockMovement(ownerACtx, material.id, {
        movementType: "PURCHASE_IN",
        quantityDelta: 10,
        reason: "Initial invoice restock",
      });
      expect(purchase.material.onHandQuantity).toBe(10);
      expect(purchase.lowStockAlertCreated).toBe(false);

      // Material with history cannot be hard deleted -> 409 MATERIAL_HAS_HISTORY
      await expect(deleteMaterial(ownerACtx, material.id)).rejects.toMatchObject({
        status: 409,
        code: "MATERIAL_HAS_HISTORY",
      });

      // USE_OUT -7 -> crosses from 10 to 3 (< 5) -> raises 1 OPEN LOW_STOCK alert
      const use1 = await recordStockMovement(ownerACtx, material.id, {
        movementType: "USE_OUT",
        quantityDelta: -7,
        reason: "Daily procedures",
      });
      expect(use1.material.onHandQuantity).toBe(3);
      expect(use1.lowStockAlertCreated).toBe(true);

      // Further consumption while already below threshold (-1 -> 2) creates ZERO duplicate alerts
      const use2 = await recordStockMovement(ownerACtx, material.id, {
        movementType: "USE_OUT",
        quantityDelta: -1,
        reason: "Afternoon procedure",
      });
      expect(use2.material.onHandQuantity).toBe(2);
      expect(use2.lowStockAlertCreated).toBe(false);

      // Negative stock blocked when allowNegativeStock = false
      await expect(
        recordStockMovement(ownerACtx, material.id, {
          movementType: "USE_OUT",
          quantityDelta: -5,
          reason: "Too much usage",
        })
      ).rejects.toMatchObject({
        status: 422,
        code: "NEGATIVE_STOCK_NOT_ALLOWED",
      });

      // Notifications inbox, mark read, and acknowledge idempotency
      const inbox = await listNotifications(ownerACtx, {
        status: "OPEN",
        type: "LOW_STOCK",
      });
      const alert = inbox.items.find((n) => n.relatedEntityId === material.id);
      expect(alert).toBeDefined();
      if (!alert) throw new Error("Expected low-stock alert");

      // Desk user without materials.alerts.manage / notifications.manage cannot acknowledge
      await expect(acknowledgeNotification(deskACtx, alert.id)).rejects.toThrow(
        ForbiddenError
      );

      const markedRead = await markNotificationRead(ownerACtx, alert.id);
      expect(markedRead.readAt).not.toBeNull();

      const ack1 = await acknowledgeNotification(ownerACtx, alert.id);
      expect(ack1.status).toBe("ACKNOWLEDGED");
      expect(ack1.acknowledgedCount).toBeGreaterThanOrEqual(1);

      // Re-acknowledging returns idempotently with 0 extra updates/audit rows
      const ack2 = await acknowledgeNotification(ownerACtx, alert.id);
      expect(ack2.status).toBe("ACKNOWLEDGED");
      expect(ack2.acknowledgedCount).toBe(0);

      // Further consumption after acknowledgement raises no new alert
      const use3 = await recordStockMovement(ownerACtx, material.id, {
        movementType: "USE_OUT",
        quantityDelta: -1,
        reason: "Still below threshold",
      });
      expect(use3.material.onHandQuantity).toBe(1);
      expect(use3.lowStockAlertCreated).toBe(false);

      // Recovery back to >= 5 then crossing below again raises a fresh alert
      await recordStockMovement(ownerACtx, material.id, {
        movementType: "PURCHASE_IN",
        quantityDelta: 6,
        reason: "Restock above threshold",
      });
      const crossAgain = await recordStockMovement(ownerACtx, material.id, {
        movementType: "USE_OUT",
        quantityDelta: -4,
        reason: "Cross below threshold again",
      });
      expect(crossAgain.material.onHandQuantity).toBe(3);
      expect(crossAgain.lowStockAlertCreated).toBe(true);

      // Enable allowNegativeStock and verify negativeStockFlag = true
      await db.clinic.update({
        where: { id: clinicAId },
        data: { allowNegativeStock: true },
      });
      const negMove = await recordStockMovement(ownerACtx, material.id, {
        movementType: "USE_OUT",
        quantityDelta: -5,
        reason: "Emergency clinic usage",
      });
      expect(negMove.movement.resultingOnHand).toBe(-2);
      expect(negMove.movement.negativeStockFlag).toBe(true);

      // Reset allowNegativeStock back to false
      await db.clinic.update({
        where: { id: clinicAId },
        data: { allowNegativeStock: false },
      });

      // Archiving resolves open LOW_STOCK alerts and blocks new movements
      const archived = await archiveMaterial(ownerACtx, material.id);
      expect(archived.archivedAt).not.toBeNull();

      await expect(
        recordStockMovement(ownerACtx, material.id, {
          movementType: "PURCHASE_IN",
          quantityDelta: 5,
          reason: "Should fail on archived material",
        })
      ).rejects.toThrow(ConflictError);

      // Ledger history returns newest first with actor displayName
      const ledger = await listStockMovements(ownerACtx, material.id, {
        page: 1,
        pageSize: 10,
      });
      expect(ledger.items.length).toBeGreaterThanOrEqual(6);
      expect(ledger.items[0]?.actorDisplayName).toBe("Owner A");

      // Restoring works cleanly
      const restored = await restoreMaterial(ownerACtx, material.id);
      expect(restored.archivedAt).toBeNull();

      // Low-stock filter query works
      const lowStockList = await listMaterials(ownerACtx, {
        lowStockOnly: true,
      });
      expect(lowStockList.items.some((m) => m.id === material.id)).toBe(true);
    });

    it("AC-3 concurrency: serializes two simultaneous USE_OUT requests via SELECT ... FOR UPDATE with zero drift", async () => {
      const mat = await createMaterial(ownerACtx, {
        name: "Anesthetic Cartridges",
        unit: "BOX",
        lowStockThreshold: 2,
      });
      await recordStockMovement(ownerACtx, mat.id, {
        movementType: "PURCHASE_IN",
        quantityDelta: 4,
        reason: "Seed 4 boxes",
      });

      const results = await Promise.allSettled([
        recordStockMovement(ownerACtx, mat.id, {
          movementType: "USE_OUT",
          quantityDelta: -3,
          reason: "Concurrent draw 1",
        }),
        recordStockMovement(ownerACtx, mat.id, {
          movementType: "USE_OUT",
          quantityDelta: -3,
          reason: "Concurrent draw 2",
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        ValidationError
      );

      const refreshed = await getMaterialById(ownerACtx, mat.id);
      expect(refreshed.onHandQuantity).toBe(1);
    });

    it("AC-6: runs one-time 7-day escalation and idempotent daily Cairo digest", async () => {
      const mat = await createMaterial(ownerACtx, {
        name: "Sterilization Pouches",
        unit: "BOX",
        lowStockThreshold: 5,
      });
      await recordStockMovement(ownerACtx, mat.id, {
        movementType: "PURCHASE_IN",
        quantityDelta: 6,
        reason: "Initial stock",
      });
      await recordStockMovement(ownerACtx, mat.id, {
        movementType: "USE_OUT",
        quantityDelta: -4,
        reason: "Drop below threshold",
      });

      // Backdate the OPEN LOW_STOCK alert to 8 days ago
      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
      await db.notification.updateMany({
        where: {
          clinicId: clinicAId,
          relatedEntityId: mat.id,
          type: "LOW_STOCK",
          status: "OPEN",
        },
        data: { createdAt: eightDaysAgo },
      });

      const esc1 = await runLowStockEscalationJob({ clinicId: clinicAId });
      expect(esc1.escalatedMaterials).toBe(1);
      expect(esc1.createdEscalations).toBe(1);

      // Running escalation a second time creates 0 duplicate escalations
      const esc2 = await runLowStockEscalationJob({ clinicId: clinicAId });
      expect(esc2.escalatedMaterials).toBe(0);
      expect(esc2.createdEscalations).toBe(0);

      // Running daily digest twice on the same Cairo date creates 1 digest per eligible recipient
      const digest1 = await runDailyLowStockDigestJob({ clinicId: clinicAId });
      expect(digest1.createdDigests).toBe(1);

      const digest2 = await runDailyLowStockDigestJob({ clinicId: clinicAId });
      expect(digest2.createdDigests).toBe(0);
    });

    it("AC-7: verifies zero drift across 100 movements and detects simulated DB discrepancy", async () => {
      const mat = await createMaterial(ownerBCtx, {
        name: "Dental Bibs Pack",
        unit: "BOX",
        lowStockThreshold: 2,
      });

      // Seed 95 historical movements in a single batch (starting at +10, then
      // alternating +2/-1) and sync the projected balance, then apply 5 live
      // movements through `recordStockMovement` so the fixture totals 100 rows.
      const batchRows: Array<{
        clinicId: string;
        materialId: string;
        movementType: "PURCHASE_IN" | "USE_OUT";
        quantityDelta: number;
        resultingOnHand: number;
        negativeStockFlag: boolean;
        reason: string;
        actorUserId: string;
        occurredAt: Date;
      }> = [];
      let running = 0;
      const baseTime = Date.now() - 100_000;
      for (let i = 1; i <= 95; i += 1) {
        const delta = i === 1 ? 10 : i % 2 === 0 ? 2 : -1;
        running += delta;
        batchRows.push({
          clinicId: clinicBId,
          materialId: mat.id,
          movementType: delta > 0 ? "PURCHASE_IN" : "USE_OUT",
          quantityDelta: delta,
          resultingOnHand: running,
          negativeStockFlag: running < 0,
          reason: `Seed movement ${i}`,
          actorUserId: ownerBId,
          occurredAt: new Date(baseTime + i * 1000),
        });
      }

      await db.$transaction([
        db.stockMovement.createMany({ data: batchRows }),
        db.material.update({
          where: { clinicId_id: { clinicId: clinicBId, id: mat.id } },
          data: { onHandQuantity: running },
        }),
      ]);

      for (let i = 96; i <= 100; i += 1) {
        await recordStockMovement(ownerBCtx, mat.id, {
          movementType: i % 2 === 0 ? "PURCHASE_IN" : "USE_OUT",
          quantityDelta: i % 2 === 0 ? 2 : -1,
          reason: `Live movement ${i}`,
        });
      }

      const totalMovements = await db.stockMovement.count({
        where: { clinicId: clinicBId, materialId: mat.id },
      });
      expect(totalMovements).toBe(100);

      const cleanCheck = await runStockProjectionDriftCheck({
        clinicId: clinicBId,
      });
      expect(cleanCheck.checkedMaterials).toBeGreaterThanOrEqual(1);
      expect(cleanCheck.driftCount).toBe(0);

      // Simulate manual DB drift and confirm detection + audit log
      await db.material.update({
        where: { clinicId_id: { clinicId: clinicBId, id: mat.id } },
        data: { onHandQuantity: 999 },
      });

      const driftCheck = await runStockProjectionDriftCheck({
        clinicId: clinicBId,
      });
      expect(driftCheck.driftCount).toBe(1);
      expect(driftCheck.drifts[0]?.materialId).toBe(mat.id);

      const driftAudit = await db.auditLog.findFirst({
        where: {
          clinicId: clinicBId,
          entityId: mat.id,
          action: "stock.projection_drift_detected",
          actorSource: "JOB",
        },
      });
      expect(driftAudit).not.toBeNull();
    });
  }
);
