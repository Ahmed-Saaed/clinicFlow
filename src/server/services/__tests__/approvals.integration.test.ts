import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { resolveEffectivePermissions } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { ConflictError, NotFoundError, ValidationError } from "@/server/lib/errors";
import {
  closeApprovalRequest,
  createApprovalRequest,
  generateDailyChaseTasksForClinic,
  getApprovalRequestById,
  getChaseListAndSummary,
  recordApprovalChase,
  updateApprovalRequest,
} from "@/server/services/approval.service";
import {
  createInsurer,
  listInsurers,
  updateInsurer,
} from "@/server/services/insurer.service";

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
      name: "Approvals Test Clinic",
      slug: `approvals-clinic-${params.clinicId.slice(0, 8)}`,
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
  "Insurers, approval requests & chase list (PostgreSQL integration)",
  () => {
    const db = getSystemDb();

    let clinicAId: string;
    let clinicBId: string;
    let ownerAUserId: string;
    let deskAUserId: string;
    let ownerBUserId: string;

    let ownerACtx: AuthContext;
    let deskACtx: AuthContext;
    let ownerBCtx: AuthContext;

    let patientAId: string;
    let insurer1Id: string;
    let insurer2Id: string;

    beforeAll(async () => {
      const suffix = randomUUID().slice(0, 8);

      const [clinicA, clinicB, ownerA, deskA, ownerB] = await Promise.all([
        db.clinic.create({
          data: {
            name: `Approvals Clinic A ${suffix}`,
            slug: `approvals-a-${suffix}`,
          },
        }),
        db.clinic.create({
          data: {
            name: `Approvals Clinic B ${suffix}`,
            slug: `approvals-b-${suffix}`,
          },
        }),
        db.user.create({
          data: {
            email: `approvals-owner-a-${suffix}@clinicflow.example`,
            displayName: "Approvals Owner A",
          },
        }),
        db.user.create({
          data: {
            email: `approvals-desk-a-${suffix}@clinicflow.example`,
            displayName: "Approvals Desk A",
          },
        }),
        db.user.create({
          data: {
            email: `approvals-owner-b-${suffix}@clinicflow.example`,
            displayName: "Approvals Owner B",
          },
        }),
      ]);

      clinicAId = clinicA.id;
      clinicBId = clinicB.id;
      ownerAUserId = ownerA.id;
      deskAUserId = deskA.id;
      ownerBUserId = ownerB.id;

      const [memOwnerA, memDeskA, memOwnerB, patientA] = await Promise.all([
        db.clinicMembership.create({
          data: { clinicId: clinicAId, userId: ownerAUserId, role: "OWNER" },
        }),
        db.clinicMembership.create({
          data: { clinicId: clinicAId, userId: deskAUserId, role: "DESK" },
        }),
        db.clinicMembership.create({
          data: { clinicId: clinicBId, userId: ownerBUserId, role: "OWNER" },
        }),
        db.patient.create({
          data: {
            clinicId: clinicAId,
            fullName: "Test Insurance Patient",
            phoneE164: `+20109${Math.floor(1000000 + Math.random() * 8999999)}`,
          },
        }),
      ]);

      patientAId = patientA.id;
      ownerACtx = buildAuthContext({
        clinicId: clinicAId,
        userId: ownerAUserId,
        membershipId: memOwnerA.id,
        role: "OWNER",
      });
      deskACtx = buildAuthContext({
        clinicId: clinicAId,
        userId: deskAUserId,
        membershipId: memDeskA.id,
        role: "DESK",
      });
      ownerBCtx = buildAuthContext({
        clinicId: clinicBId,
        userId: ownerBUserId,
        membershipId: memOwnerB.id,
        role: "OWNER",
      });
    });

    afterAll(async () => {
      const clinicIds = [clinicAId, clinicBId].filter(Boolean);
      const userIds = [ownerAUserId, deskAUserId, ownerBUserId].filter(Boolean);

      if (clinicIds.length > 0) {
        await db.approvalChaseTask.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.approvalRequest.deleteMany({ where: { clinicId: { in: clinicIds } } });
        await db.insurer.deleteMany({ where: { clinicId: { in: clinicIds } } });
        await db.notification.deleteMany({ where: { clinicId: { in: clinicIds } } });
        await db.auditLog.deleteMany({ where: { clinicId: { in: clinicIds } } });
        await db.patient.deleteMany({ where: { clinicId: { in: clinicIds } } });
        await db.clinicMembership.deleteMany({
          where: { clinicId: { in: clinicIds } },
        });
        await db.clinic.deleteMany({ where: { id: { in: clinicIds } } });
      }
      if (userIds.length > 0) {
        await db.user.deleteMany({ where: { id: { in: userIds } } });
      }
    });

    it("manages clinic insurers with active name uniqueness and turnaround rules", async () => {
      const first = await createInsurer(ownerACtx, {
        name: "Delta Care Egypt",
        contactChannel: "hotline 19001",
        portalUrl: "https://portal.deltacare.example",
        defaultTurnaroundHours: 24,
      });
      insurer1Id = first.id;

      const second = await createInsurer(ownerACtx, {
        name: "Cairo Med Insurance",
        contactChannel: "approvals@cairomed.example",
        defaultTurnaroundHours: 48,
      });
      insurer2Id = second.id;

      await expect(
        createInsurer(ownerACtx, {
          name: "Delta Care Egypt",
          contactChannel: "other",
          defaultTurnaroundHours: 24,
        })
      ).rejects.toThrow(ConflictError);

      // Deactivating allows another active insurer or reactivating cleanly
      const inactive = await updateInsurer(ownerACtx, insurer2Id, { active: false });
      expect(inactive.active).toBe(false);

      const activeList = await listInsurers(ownerACtx, { includeInactive: false });
      expect(activeList.items.map((i) => i.id)).toEqual([insurer1Id]);

      await expect(
        createApprovalRequest(ownerACtx, {
          patientId: patientAId,
          insurerId: insurer2Id,
          serviceCode: "D9999",
        })
      ).rejects.toThrow(ValidationError);

      // Reactivate insurer2 for subsequent tests
      const reactivated = await updateInsurer(ownerACtx, insurer2Id, { active: true });
      expect(reactivated.active).toBe(true);
    });

    it("creates approvals without clinical fields, defaults turnaround, and sorts chase list by longest wait first", async () => {
      const fixedNow = new Date("2027-01-02T12:00:00.000Z");

      // Extra clinical field must be rejected by strict Zod validation
      await expect(
        createApprovalRequest(
          deskACtx,
          {
            patientId: patientAId,
            insurerId: insurer1Id,
            serviceCode: "D2740",
            diagnosis: "Forbidden clinical text",
          },
          fixedNow
        )
      ).rejects.toThrow(ZodError);

      // 30h ago (24h default turnaround from insurer1 -> overdue by 6h)
      const app30 = await createApprovalRequest(
        deskACtx,
        {
          patientId: patientAId,
          insurerId: insurer1Id,
          serviceCode: "CODE-30H",
          requestedAt: new Date(fixedNow.getTime() - 30 * 3_600_000).toISOString(),
        },
        fixedNow
      );
      expect(app30.promisedTurnaroundHours).toBe(24);
      expect(app30.hoursWaiting).toBe(30);
      expect(app30.isOverdue).toBe(true);

      // 60h ago (48h default turnaround from insurer2 -> overdue by 12h, longest wait)
      const app60 = await createApprovalRequest(
        deskACtx,
        {
          patientId: patientAId,
          insurerId: insurer2Id,
          serviceCode: "CODE-60H",
          requestedAt: new Date(fixedNow.getTime() - 60 * 3_600_000).toISOString(),
        },
        fixedNow
      );
      expect(app60.promisedTurnaroundHours).toBe(48);
      expect(app60.hoursWaiting).toBe(60);
      expect(app60.isOverdue).toBe(true);

      // 10h ago (24h turnaround -> within SLA, must NOT appear in chase list)
      const app10 = await createApprovalRequest(
        deskACtx,
        {
          patientId: patientAId,
          insurerId: insurer1Id,
          serviceCode: "CODE-10H",
          requestedAt: new Date(fixedNow.getTime() - 10 * 3_600_000).toISOString(),
        },
        fixedNow
      );
      expect(app10.isOverdue).toBe(false);

      // Verify read-time hoursWaiting increases when read 5 hours later
      const app30Later = await getApprovalRequestById(
        deskACtx,
        app30.id,
        new Date(fixedNow.getTime() + 5 * 3_600_000)
      );
      expect(app30Later.hoursWaiting).toBe(35);

      // Verify chase list order and daily summary reconciliation
      const chaseList = await getChaseListAndSummary(deskACtx, {}, fixedNow);
      expect(chaseList.totalOverdueCount).toBe(2);
      expect(chaseList.items.map((item) => item.id)).toEqual([app60.id, app30.id]);
      expect(chaseList.items.some((item) => item.id === app10.id)).toBe(false);

      const summarySum = chaseList.dailySummaryByInsurer.reduce(
        (sum, row) => sum + row.overdueCount,
        0
      );
      expect(summarySum).toBe(chaseList.totalOverdueCount);
      expect(chaseList.dailySummaryByInsurer).toHaveLength(2);
    });

    it("generates at most one chase task per overdue approval per day and keeps manual chases idempotent", async () => {
      const fixedNow = new Date("2027-01-02T12:00:00.000Z");

      const firstRun = await generateDailyChaseTasksForClinic(
        clinicAId,
        "Africa/Cairo",
        { now: fixedNow, actorSource: "JOB" }
      );
      expect(firstRun.overdueCount).toBe(2);
      expect(firstRun.tasksCreated).toBe(2);
      expect(firstRun.notificationsCreated).toBe(2); // ownerA + deskA

      // Running the daily chase job a second time on the same Cairo day creates zero duplicates
      const secondRun = await generateDailyChaseTasksForClinic(
        clinicAId,
        "Africa/Cairo",
        { now: new Date("2027-01-02T16:00:00.000Z"), actorSource: "JOB" }
      );
      expect(secondRun.overdueCount).toBe(2);
      expect(secondRun.tasksCreated).toBe(0);
      expect(secondRun.notificationsCreated).toBe(0);

      // Manual chase on the same day updates today's task instead of creating a second row
      const chaseList = await getChaseListAndSummary(deskACtx, {}, fixedNow);
      const targetId = chaseList.items[0]!.id;

      const manualChase = await recordApprovalChase(
        deskACtx,
        targetId,
        {
          channel: "phone",
          contactedPerson: "Mona (Approvals Desk)",
          insurerReference: "REF-2027-99",
          outcome: "Escalated to senior reviewer",
          markCompleted: true,
        },
        fixedNow
      );
      expect(manualChase.created).toBe(false);
      expect(manualChase.chaseTask.status).toBe("COMPLETED");
      expect(manualChase.approval.chaseTasks).toHaveLength(1);
    });

    it("enforces mandatory close reasons, removes closed approvals from the chase list, and isolates tenants", async () => {
      const fixedNow = new Date("2027-01-02T12:00:00.000Z");
      const chaseListBefore = await getChaseListAndSummary(deskACtx, {}, fixedNow);
      const [firstOverdue, secondOverdue] = chaseListBefore.items;
      expect(firstOverdue).toBeDefined();
      expect(secondOverdue).toBeDefined();

      // Cross-clinic isolation: Clinic B cannot read, chase, or close Clinic A's approval
      await expect(
        getApprovalRequestById(ownerBCtx, firstOverdue!.id, fixedNow)
      ).rejects.toThrow(NotFoundError);
      await expect(
        recordApprovalChase(
          ownerBCtx,
          firstOverdue!.id,
          { outcome: "hijack" },
          fixedNow
        )
      ).rejects.toThrow(NotFoundError);
      await expect(
        closeApprovalRequest(
          ownerBCtx,
          firstOverdue!.id,
          { status: "APPROVED" },
          fixedNow
        )
      ).rejects.toThrow(NotFoundError);

      // Rejecting or abandoning without a reason is refused
      await expect(
        closeApprovalRequest(
          deskACtx,
          firstOverdue!.id,
          { status: "REJECTED", closeReason: "" },
          fixedNow
        )
      ).rejects.toThrow(ZodError);
      await expect(
        closeApprovalRequest(
          deskACtx,
          firstOverdue!.id,
          { status: "ABANDONED" },
          fixedNow
        )
      ).rejects.toThrow(ZodError);

      // Closing as APPROVED removes it from chase list and blocks further mutations
      const closed = await closeApprovalRequest(
        deskACtx,
        firstOverdue!.id,
        { status: "APPROVED" },
        fixedNow
      );
      expect(closed.status).toBe("APPROVED");
      expect(closed.closedAt).not.toBeNull();
      expect(closed.closedByUserId).toBe(deskAUserId);

      await expect(
        updateApprovalRequest(deskACtx, firstOverdue!.id, { serviceCode: "D0001" })
      ).rejects.toThrow(ConflictError);
      await expect(
        recordApprovalChase(deskACtx, firstOverdue!.id, { outcome: "late" }, fixedNow)
      ).rejects.toThrow(ConflictError);

      const chaseListAfter = await getChaseListAndSummary(deskACtx, {}, fixedNow);
      expect(chaseListAfter.totalOverdueCount).toBe(1);
      expect(chaseListAfter.items.map((item) => item.id)).toEqual([secondOverdue!.id]);

      // Closing as REJECTED with a valid reason succeeds and empties the chase list
      const rejected = await closeApprovalRequest(
        deskACtx,
        secondOverdue!.id,
        { status: "REJECTED", closeReason: "Policy coverage limit reached" },
        fixedNow
      );
      expect(rejected.status).toBe("REJECTED");
      expect(rejected.closeReason).toBe("Policy coverage limit reached");

      const emptyChaseList = await getChaseListAndSummary(deskACtx, {}, fixedNow);
      expect(emptyChaseList.totalOverdueCount).toBe(0);
      expect(emptyChaseList.dailySummaryByInsurer).toEqual([]);
    });
  }
);
