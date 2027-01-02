import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { resolveEffectivePermissions } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { ForbiddenError, NotFoundError } from "@/server/lib/errors";
import { createMaterial } from "@/server/services/material.service";
import {
  deletePriceAlertRule,
  listPriceAlertRules,
  upsertPriceAlertRule,
} from "@/server/services/price-alert-rule.service";
import {
  listMaterialPriceHistory,
  recordPriceObservation,
} from "@/server/services/price-observation.service";
import { createSupplier } from "@/server/services/supplier.service";

const hasDatabase = Boolean(process.env.DATABASE_URL);

function buildAuthContext(params: {
  clinicId: string;
  userId: string;
  membershipId: string;
  role: "OWNER" | "DESK" | "OPERATOR";
  extraPermissions?: string[];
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
      name: "Price Test Clinic",
      slug: `price-clinic-${params.clinicId.slice(0, 8)}`,
      defaultLocale: "AR",
      timezone: "Africa/Cairo",
      defaultCurrency: "EGP",
      reminderSendHour: 18,
      allowNegativeStock: false,
      defaultLowStockThreshold: 5,
      isDemo: false,
    },
    availableClinics: [],
  };
}

describe.skipIf(!hasDatabase)(
  "Supplier price observations & alerts (PostgreSQL integration)",
  () => {
    const db = getSystemDb();

    let clinicAId: string;
    let clinicBId: string;
    let ownerAUserId: string;
    let operatorAUserId: string;
    let deskAUserId: string;
    let ownerBUserId: string;

    let ownerACtx: AuthContext;
    let deskACtx: AuthContext;
    let ownerBCtx: AuthContext;

    let materialId: string;
    let supplier1Id: string;
    let supplier2Id: string;

    beforeAll(async () => {
      const suffix = randomUUID().slice(0, 8);

      const [clinicA, clinicB, ownerA, operatorA, deskA, ownerB] = await Promise.all([
        db.clinic.create({
          data: {
            name: `Price Clinic A ${suffix}`,
            slug: `price-a-${suffix}`,
          },
        }),
        db.clinic.create({
          data: {
            name: `Price Clinic B ${suffix}`,
            slug: `price-b-${suffix}`,
          },
        }),
        db.user.create({
          data: {
            email: `price-owner-a-${suffix}@clinicflow.example`,
            displayName: "Owner A",
          },
        }),
        db.user.create({
          data: {
            email: `price-op-a-${suffix}@clinicflow.example`,
            displayName: "Operator A",
          },
        }),
        db.user.create({
          data: {
            email: `price-desk-a-${suffix}@clinicflow.example`,
            displayName: "Desk A",
          },
        }),
        db.user.create({
          data: {
            email: `price-owner-b-${suffix}@clinicflow.example`,
            displayName: "Owner B",
          },
        }),
      ]);

      clinicAId = clinicA.id;
      clinicBId = clinicB.id;
      ownerAUserId = ownerA.id;
      operatorAUserId = operatorA.id;
      deskAUserId = deskA.id;
      ownerBUserId = ownerB.id;

      const [mOwnerA, , mDeskA, mOwnerB] = await Promise.all([
        db.clinicMembership.create({
          data: { clinicId: clinicAId, userId: ownerAUserId, role: "OWNER" },
        }),
        db.clinicMembership.create({
          data: {
            clinicId: clinicAId,
            userId: operatorAUserId,
            role: "OPERATOR",
          },
        }),
        db.clinicMembership.create({
          data: { clinicId: clinicAId, userId: deskAUserId, role: "DESK" },
        }),
        db.clinicMembership.create({
          data: { clinicId: clinicBId, userId: ownerBUserId, role: "OWNER" },
        }),
      ]);

      ownerACtx = buildAuthContext({
        clinicId: clinicAId,
        userId: ownerAUserId,
        membershipId: mOwnerA.id,
        role: "OWNER",
      });
      deskACtx = buildAuthContext({
        clinicId: clinicAId,
        userId: deskAUserId,
        membershipId: mDeskA.id,
        role: "DESK",
      });
      ownerBCtx = buildAuthContext({
        clinicId: clinicBId,
        userId: ownerBUserId,
        membershipId: mOwnerB.id,
        role: "OWNER",
      });

      const material = await createMaterial(ownerACtx, {
        name: "Composite Resin A2",
        unit: "PIECE",
        category: "Restorative",
      });
      materialId = material.id;

      const [sup1, sup2] = await Promise.all([
        createSupplier(ownerACtx, { name: "Nile Dental Supply" }),
        createSupplier(ownerACtx, { name: "Alex Medical Trading" }),
      ]);
      supplier1Id = sup1.id;
      supplier2Id = sup2.id;

      // Configure clinic default alert rule: >= 10% increase.
      await upsertPriceAlertRule(ownerACtx, {
        materialId: null,
        direction: "INCREASE",
        thresholdPercent: 10,
        enabled: true,
      });
    });

    afterAll(async () => {
      const clinicIds = [clinicAId, clinicBId].filter(Boolean);
      if (clinicIds.length > 0) {
        await db.notification.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.materialPriceObservation.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.materialPriceAlertRule.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.auditLog.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.material.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.supplier.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.clinicMembership.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.clinic.deleteMany({
          where: { id: { in: clinicIds } },
        });
      }

      const userIds = [ownerAUserId, operatorAUserId, deskAUserId, ownerBUserId].filter(
        Boolean
      );
      if (userIds.length > 0) {
        await db.user.deleteMany({ where: { id: { in: userIds } } });
      }
    });

    it("rejects missing sourceReference or observedAt without writing partial rows", async () => {
      await expect(
        recordPriceObservation(ownerACtx, materialId, {
          supplierId: supplier1Id,
          unitPriceMinor: 45000,
          quantityPriced: 1,
          unitPriced: "syringe",
          observedAt: "2027-01-01",
          sourceType: "INVOICE",
          sourceReference: "   ",
        })
      ).rejects.toBeInstanceOf(ZodError);

      await expect(
        recordPriceObservation(ownerACtx, materialId, {
          supplierId: supplier1Id,
          unitPriceMinor: 45000,
          quantityPriced: 1,
          unitPriced: "syringe",
          observedAt: "",
          sourceType: "INVOICE",
          sourceReference: "INV-001",
        })
      ).rejects.toBeInstanceOf(ZodError);

      const count = await db.materialPriceObservation.count({
        where: { clinicId: clinicAId, materialId },
      });
      expect(count).toBe(0);
    });

    it("blocks unauthorized receptionists (DESK) from reading/writing prices and rules", async () => {
      await expect(
        recordPriceObservation(deskACtx, materialId, {
          supplierId: supplier1Id,
          unitPriceMinor: 45000,
          quantityPriced: 1,
          unitPriced: "syringe",
          observedAt: "2027-01-01",
          sourceType: "INVOICE",
          sourceReference: "INV-DESK-1",
        })
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        listMaterialPriceHistory(deskACtx, materialId, {})
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(listPriceAlertRules(deskACtx)).rejects.toBeInstanceOf(
        ForbiddenError
      );
    });

    it("isolates suppliers and currencies, returns newest-first history without averages, and alerts only eligible recipients", async () => {
      // 1. Baseline observation for Supplier 1 (EGP)
      const obs1 = await recordPriceObservation(ownerACtx, materialId, {
        supplierId: supplier1Id,
        unitPriceMinor: 40000,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "syringe",
        observedAt: "2027-01-01",
        sourceType: "INVOICE",
        sourceReference: "INV-S1-001",
      });
      expect(obs1.observation.comparison).toBeNull();
      expect(obs1.alertTriggered).toBe(false);
      expect(obs1.alertsCreated).toBe(0);

      // 2. Supplier 2 (EGP) at much higher price -> MUST NOT compare against Supplier 1!
      const obs2 = await recordPriceObservation(ownerACtx, materialId, {
        supplierId: supplier2Id,
        unitPriceMinor: 80000,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "syringe",
        observedAt: "2027-01-02",
        sourceType: "QUOTE",
        sourceReference: "QT-S2-001",
      });
      expect(obs2.observation.comparison).toBeNull();
      expect(obs2.alertTriggered).toBe(false);

      // 3. Supplier 1 in USD -> MUST NOT compare against Supplier 1 EGP!
      const obsUsd = await recordPriceObservation(ownerACtx, materialId, {
        supplierId: supplier1Id,
        unitPriceMinor: 2500,
        currencyCode: "USD",
        quantityPriced: 1,
        unitPriced: "syringe",
        observedAt: "2027-01-02",
        sourceType: "QUOTE",
        sourceReference: "QT-S1-USD-1",
      });
      expect(obsUsd.observation.comparison).toBeNull();
      expect(obsUsd.alertTriggered).toBe(false);

      // 4. Supplier 1 EGP increases 15% (40000 -> 46000) -> triggers alert for Owner + Operator (NOT Desk!)
      const obs3 = await recordPriceObservation(ownerACtx, materialId, {
        supplierId: supplier1Id,
        unitPriceMinor: 46000,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "syringe",
        observedAt: "2027-01-03",
        sourceType: "INVOICE",
        sourceReference: "INV-S1-002",
      });
      expect(obs3.observation.comparison?.absoluteChangeMinor).toBe(6000);
      expect(obs3.observation.comparison?.percentageChange).toBe(15);
      expect(obs3.alertTriggered).toBe(true);
      // Exactly 2 eligible recipients: Owner A + Operator A (Desk A excluded!)
      expect(obs3.alertsCreated).toBe(2);

      // 5. Duplicate submission of obs3 -> deduplicated, zero extra observations, zero extra alerts
      const dup = await recordPriceObservation(ownerACtx, materialId, {
        supplierId: supplier1Id,
        unitPriceMinor: 46000,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "syringe",
        observedAt: "2027-01-03",
        sourceType: "INVOICE",
        sourceReference: "INV-S1-002",
      });
      expect(dup.deduplicated).toBe(true);
      expect(dup.observation.id).toBe(obs3.observation.id);
      expect(dup.alertsCreated).toBe(0);

      // Confirm Desk A received zero PRICE_CHANGE notifications
      const deskNotifs = await db.notification.findMany({
        where: {
          clinicId: clinicAId,
          recipientUserId: deskAUserId,
          type: "PRICE_CHANGE",
        },
      });
      expect(deskNotifs).toHaveLength(0);

      // Confirm Owner A and Operator A each received exactly 1 notification
      const priceNotifs = await db.notification.findMany({
        where: {
          clinicId: clinicAId,
          relatedEntityId: obs3.observation.id,
          type: "PRICE_CHANGE",
        },
      });
      expect(priceNotifs).toHaveLength(2);

      // Verify EGP history shows 3 rows across 2 suppliers, newest first, with date & source on every row
      const egpHistory = await listMaterialPriceHistory(ownerACtx, materialId, {
        currencyCode: "EGP",
      });
      expect(egpHistory.items).toHaveLength(3);
      expect(egpHistory.items[0]?.observedAt).toBe("2027-01-03");
      expect(egpHistory.items[1]?.observedAt).toBe("2027-01-02");
      expect(egpHistory.items[2]?.observedAt).toBe("2027-01-01");
      expect(egpHistory.latestBySupplier).toHaveLength(2);
      for (const row of egpHistory.items) {
        expect(row.observedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(row.sourceType).toBeTruthy();
        expect(row.sourceReference.length).toBeGreaterThan(0);
      }

      // Verify AuditLog contains zero raw price amounts
      const audit = await db.auditLog.findFirst({
        where: {
          clinicId: clinicAId,
          action: "price_observation.recorded",
          entityId: obs3.observation.id,
        },
      });
      expect(audit).not.toBeNull();
      const metaJson = JSON.stringify(audit?.metadata ?? {});
      expect(metaJson).not.toContain("46000");
      expect(metaJson).not.toContain("INV-S1-002");
    });

    it("handles zero prior price without divide-by-zero or percentage alerts", async () => {
      const freeSampleMat = await createMaterial(ownerACtx, {
        name: "Bonding Agent Sample",
        unit: "ML",
      });

      const zeroObs = await recordPriceObservation(ownerACtx, freeSampleMat.id, {
        supplierId: supplier1Id,
        unitPriceMinor: 0,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "bottle",
        observedAt: "2027-01-01",
        sourceType: "RECEIPT",
        sourceReference: "REC-FREE-01",
      });
      expect(zeroObs.observation.unitPriceMinor).toBe(0);

      const paidObs = await recordPriceObservation(ownerACtx, freeSampleMat.id, {
        supplierId: supplier1Id,
        unitPriceMinor: 35000,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "bottle",
        observedAt: "2027-01-02",
        sourceType: "INVOICE",
        sourceReference: "INV-PAID-02",
      });

      expect(paidObs.observation.comparison).toEqual({
        priorObservationId: zeroObs.observation.id,
        priorUnitPriceMinor: 0,
        priorObservedAt: "2027-01-01",
        absoluteChangeMinor: 35000,
        percentageChange: null,
        percentageUnavailableReason: "PRIOR_PRICE_ZERO",
      });
      expect(paidObs.alertTriggered).toBe(false);
      expect(paidObs.alertsCreated).toBe(0);
    });

    it("enforces cross-clinic tenant isolation and per-material rule overrides", async () => {
      await expect(
        listMaterialPriceHistory(ownerBCtx, materialId, {})
      ).rejects.toBeInstanceOf(NotFoundError);

      const override = await upsertPriceAlertRule(ownerACtx, {
        materialId,
        direction: "DECREASE",
        thresholdPercent: 5,
        enabled: true,
      });
      expect(override.materialId).toBe(materialId);

      const rules = await listPriceAlertRules(ownerACtx);
      expect(rules.clinicDefault).not.toBeNull();
      expect(rules.materialOverrides).toHaveLength(1);

      await deletePriceAlertRule(ownerACtx, override.id);
      const afterDelete = await listPriceAlertRules(ownerACtx);
      expect(afterDelete.materialOverrides).toHaveLength(0);
    });
  }
);
