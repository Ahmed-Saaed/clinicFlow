import { describe, expect, it } from "vitest";
import {
  closeApprovalRequestSchema,
  computeApprovalWaitMetrics,
  createApprovalRequestSchema,
  recordApprovalChaseSchema,
  updateApprovalRequestSchema,
} from "@/server/services/approval.service";
import {
  createInsurerSchema,
  updateInsurerSchema,
} from "@/server/services/insurer.service";

describe("Insurance pre-approval wait metrics and strict schemas (unit)", () => {
  describe("computeApprovalWaitMetrics", () => {
    const baseNow = new Date("2027-01-02T12:00:00.000Z");

    it("marks an open approval past its promised turnaround as overdue with accurate wait hours", () => {
      const requestedAt = new Date(baseNow.getTime() - 30 * 3_600_000);
      const metrics = computeApprovalWaitMetrics(requestedAt, 24, "REQUESTED", baseNow);

      expect(metrics.hoursWaiting).toBe(30);
      expect(metrics.isOverdue).toBe(true);
      expect(metrics.overdueByHours).toBe(6);
      expect(metrics.dueAt).toBe(
        new Date(requestedAt.getTime() + 24 * 3_600_000).toISOString()
      );
    });

    it("keeps an open approval inside its promised turnaround out of overdue state", () => {
      const requestedAt = new Date(baseNow.getTime() - 10 * 3_600_000);
      const metrics = computeApprovalWaitMetrics(requestedAt, 24, "CHASING", baseNow);

      expect(metrics.hoursWaiting).toBe(10);
      expect(metrics.isOverdue).toBe(false);
      expect(metrics.overdueByHours).toBe(0);
    });

    it("treats the exact turnaround boundary as not yet overdue", () => {
      const requestedAt = new Date(baseNow.getTime() - 24 * 3_600_000);
      const metrics = computeApprovalWaitMetrics(requestedAt, 24, "REQUESTED", baseNow);

      expect(metrics.hoursWaiting).toBe(24);
      expect(metrics.isOverdue).toBe(false);
      expect(metrics.overdueByHours).toBe(0);
    });

    it("never marks closed approvals (APPROVED, REJECTED, ABANDONED) as overdue", () => {
      const requestedAt = new Date(baseNow.getTime() - 96 * 3_600_000);

      for (const status of ["APPROVED", "REJECTED", "ABANDONED"] as const) {
        const metrics = computeApprovalWaitMetrics(requestedAt, 24, status, baseNow);
        expect(metrics.hoursWaiting).toBe(96);
        expect(metrics.isOverdue).toBe(false);
        expect(metrics.overdueByHours).toBe(0);
      }
    });

    it("recomputes hoursWaiting dynamically when the reference clock or requestedAt changes", () => {
      const requestedAt = new Date("2027-01-01T12:00:00.000Z");
      const earlier = computeApprovalWaitMetrics(
        requestedAt,
        24,
        "REQUESTED",
        new Date("2027-01-02T00:00:00.000Z")
      );
      const later = computeApprovalWaitMetrics(
        requestedAt,
        24,
        "REQUESTED",
        new Date("2027-01-02T18:00:00.000Z")
      );

      expect(earlier.hoursWaiting).toBe(12);
      expect(earlier.isOverdue).toBe(false);
      expect(later.hoursWaiting).toBe(30);
      expect(later.isOverdue).toBe(true);
      expect(later.overdueByHours).toBe(6);
    });

    it("clamps hoursWaiting to 0 when requestedAt is slightly ahead of now", () => {
      const requestedAt = new Date(baseNow.getTime() + 60_000);
      const metrics = computeApprovalWaitMetrics(requestedAt, 24, "REQUESTED", baseNow);

      expect(metrics.hoursWaiting).toBe(0);
      expect(metrics.isOverdue).toBe(false);
    });
  });

  describe("strict zero-clinical validation schemas", () => {
    const validPatientId = "00000000-0000-4000-8000-000000000101";
    const validInsurerId = "00000000-0000-4000-8000-000000000201";

    it("rejects unexpected clinical fields on approval creation", () => {
      const result = createApprovalRequestSchema.safeParse({
        patientId: validPatientId,
        insurerId: validInsurerId,
        serviceCode: "D2740",
        diagnosis: "ICD-10 K02.9",
      });

      expect(result.success).toBe(false);
    });

    it("rejects unexpected attachment or clinical note fields on approval update and chase", () => {
      const updateRes = updateApprovalRequestSchema.safeParse({
        serviceCode: "D2740",
        clinicalNotes: "Tooth #14 fracture",
      });
      const chaseRes = recordApprovalChaseSchema.safeParse({
        channel: "phone",
        attachmentUrl: "https://example.com/xray.jpg",
      });

      expect(updateRes.success).toBe(false);
      expect(chaseRes.success).toBe(false);
    });

    it("requires either patientId or inline patient details, never both", () => {
      const neither = createApprovalRequestSchema.safeParse({
        insurerId: validInsurerId,
        serviceCode: "D2740",
      });
      const both = createApprovalRequestSchema.safeParse({
        patientId: validPatientId,
        patient: { fullName: "Test Patient", phone: "01001234567" },
        insurerId: validInsurerId,
        serviceCode: "D2740",
      });

      expect(neither.success).toBe(false);
      expect(both.success).toBe(false);
    });

    it("refuses closing as REJECTED or ABANDONED without a non-empty closeReason", () => {
      expect(closeApprovalRequestSchema.safeParse({ status: "REJECTED" }).success).toBe(
        false
      );
      expect(
        closeApprovalRequestSchema.safeParse({
          status: "REJECTED",
          closeReason: "   ",
        }).success
      ).toBe(false);
      expect(
        closeApprovalRequestSchema.safeParse({ status: "ABANDONED", closeReason: "" })
          .success
      ).toBe(false);
      expect(
        closeApprovalRequestSchema.safeParse({
          status: "REJECTED",
          closeReason: "Not covered under patient policy tier",
        }).success
      ).toBe(true);
      expect(closeApprovalRequestSchema.safeParse({ status: "APPROVED" }).success).toBe(
        true
      );
    });

    it("validates insurer portal URLs and positive integer turnaround hours", () => {
      expect(
        createInsurerSchema.safeParse({
          name: "Bad Portal Insurer",
          contactChannel: "phone",
          portalUrl: "javascript:alert(1)",
          defaultTurnaroundHours: 24,
        }).success
      ).toBe(false);

      expect(
        createInsurerSchema.safeParse({
          name: "Zero SLA Insurer",
          contactChannel: "phone",
          defaultTurnaroundHours: 0,
        }).success
      ).toBe(false);

      expect(updateInsurerSchema.safeParse({}).success).toBe(false);

      expect(
        createInsurerSchema.safeParse({
          name: "Valid Insurer",
          contactChannel: "approvals@insurer.example",
          portalUrl: "https://portal.insurer.example",
          defaultTurnaroundHours: 48,
        }).success
      ).toBe(true);
    });
  });
});
