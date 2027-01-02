import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSystemDb } from "@/server/db/prisma";
import { getTenantDb, type TenantContext } from "@/server/db/tenant";
import { TenantContextError } from "@/server/lib/errors";
import { hashPhoneForTombstone } from "@/server/lib/phone";
import { toClinicLocalDate } from "@/server/lib/time";
import { DEMO_IDS, seedDemoClinic } from "../../../../prisma/seed";

// Load local .env for direct Vitest execution when DATABASE_URL is not already in process.env.
if (!process.env.DATABASE_URL && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(".env");
}

const EXPECTED_TABLES = [
  "appointments",
  "approval_chase_tasks",
  "approval_requests",
  "audit_logs",
  "clinic_memberships",
  "clinics",
  "doctors",
  "insurers",
  "material_price_alert_rules",
  "material_price_observations",
  "materials",
  "message_events",
  "notifications",
  "patient_consents",
  "patients",
  "phone_tombstones",
  "reminders",
  "stock_movements",
  "suppliers",
  "users",
];

describe("Core data model PostgreSQL integration (Spec 0002)", () => {
  const systemDb = getSystemDb();

  // Ephemeral test clinics and users created solely for this test run and cleaned up in afterAll.
  const runSuffix = randomUUID().slice(0, 8);
  const clinicAId = randomUUID();
  const clinicBId = randomUUID();
  const userAId = randomUUID();
  const userBId = randomUUID();

  const ctxA: TenantContext = {
    clinicId: clinicAId,
    userId: userAId,
    role: "OWNER",
  };
  const ctxB: TenantContext = {
    clinicId: clinicBId,
    userId: userBId,
    role: "OWNER",
  };

  beforeAll(async () => {
    await systemDb.clinic.createMany({
      data: [
        {
          id: clinicAId,
          name: `Test Clinic A ${runSuffix}`,
          slug: `test-clinic-a-${runSuffix}`,
        },
        {
          id: clinicBId,
          name: `Test Clinic B ${runSuffix}`,
          slug: `test-clinic-b-${runSuffix}`,
        },
      ],
    });

    await systemDb.user.createMany({
      data: [
        {
          id: userAId,
          email: `owner-a-${runSuffix}@clinicflow.test`,
          displayName: "Owner A",
        },
        {
          id: userBId,
          email: `owner-b-${runSuffix}@clinicflow.test`,
          displayName: "Owner B",
        },
      ],
    });

    await systemDb.clinicMembership.createMany({
      data: [
        { clinicId: clinicAId, userId: userAId, role: "OWNER" },
        { clinicId: clinicBId, userId: userBId, role: "OWNER" },
      ],
    });
  });

  afterAll(async () => {
    // Delete child rows in reverse dependency order for the two ephemeral test clinics.
    const clinicIds = [clinicAId, clinicBId];
    await systemDb.approvalChaseTask.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.approvalRequest.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.insurer.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.notification.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.materialPriceAlertRule.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.materialPriceObservation.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.stockMovement.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.supplier.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.material.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.messageEvent.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.reminder.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.appointment.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.doctor.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.phoneTombstone.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.patientConsent.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.patient.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.auditLog.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.clinicMembership.deleteMany({
      where: { clinicId: { in: clinicIds } },
    });
    await systemDb.user.deleteMany({
      where: { id: { in: [userAId, userBId] } },
    });
    await systemDb.clinic.deleteMany({
      where: { id: { in: clinicIds } },
    });
  });

  it("AC-1 & AC-4: live schema has all 20 tables and zero clinical or hours_waiting columns", async () => {
    const tables = await systemDb.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `;
    const tableNames = tables.map((t) => t.table_name);

    for (const expected of EXPECTED_TABLES) {
      expect(tableNames).toContain(expected);
    }

    const forbiddenColumns = await systemDb.$queryRaw<
      Array<{ table_name: string; column_name: string }>
    >`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND column_name IN (
          'diagnosis',
          'clinical_notes',
          'treatment_plan',
          'medical_attachment',
          'hours_waiting'
        )
    `;
    expect(forbiddenColumns).toEqual([]);
  });

  it("AC-2: PostgreSQL composite FKs physically reject cross-clinic relations", async () => {
    const dbA = getTenantDb(ctxA);
    const patientA = await dbA.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Patient A Cross Test",
        phoneE164: "+201099000001",
      },
    });

    // Attempt to create an Appointment in Clinic B pointing to Clinic A's Patient.
    await expect(
      systemDb.appointment.create({
        data: {
          clinicId: clinicBId,
          patientId: patientA.id,
          startsAt: new Date("2027-02-01T10:00:00.000Z"),
        },
      })
    ).rejects.toMatchObject({ code: "P2003" });

    // Attempt to assign Clinic A's user as recipient of a Clinic B Notification.
    await expect(
      systemDb.notification.create({
        data: {
          clinicId: clinicBId,
          recipientUserId: userAId,
          type: "REMINDER_FAILURE",
          title: "Cross-tenant test",
          relatedEntityType: "Reminder",
          relatedEntityId: randomUUID(),
          dedupeKey: `cross-${runSuffix}`,
        },
      })
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("AC-3: getTenantDb enforces clinicId scoping, blocks OR bypasses, tamper, append-only mutations, and strips global/raw surfaces", async () => {
    const dbA = getTenantDb(ctxA);
    const dbB = getTenantDb(ctxB);

    // Stripped runtime surfaces on both db and interactive transaction tx.
    const rawDbView = dbA as unknown as Record<string, unknown>;
    expect(rawDbView.clinic).toBeUndefined();
    expect(rawDbView.user).toBeUndefined();
    expect(rawDbView.$queryRaw).toBeUndefined();
    expect(rawDbView.$executeRaw).toBeUndefined();
    expect(rawDbView.$queryRawUnsafe).toBeUndefined();
    expect(rawDbView.$executeRawUnsafe).toBeUndefined();

    await dbA.$transaction(async (tx) => {
      const rawTxView = tx as unknown as Record<string, unknown>;
      expect(rawTxView.clinic).toBeUndefined();
      expect(rawTxView.user).toBeUndefined();
      expect(rawTxView.$queryRaw).toBeUndefined();
      expect(rawTxView.$executeRaw).toBeUndefined();
    });

    const patientA = await dbA.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Scoped Patient A",
        phoneE164: "+201099000002",
      },
    });

    // Clinic B sees zero rows from Clinic A even with an OR filter or findUnique by ID.
    const bypassRows = await dbB.patient.findMany({
      where: {
        OR: [{ id: patientA.id }, { fullName: "Scoped Patient A" }],
      },
    });
    expect(bypassRows).toHaveLength(0);

    const uniqueLookup = await dbB.patient.findUnique({
      where: { id: patientA.id },
    });
    expect(uniqueLookup).toBeNull();

    // Tampered clinicId in where, create, or update throws TenantContextError.
    await expect(
      dbB.patient.findMany({ where: { clinicId: clinicAId } })
    ).rejects.toThrow(TenantContextError);

    await expect(
      dbB.patient.create({
        data: {
          clinicId: clinicAId,
          fullName: "Tampered Create",
          phoneE164: "+201099000003",
        },
      })
    ).rejects.toThrow(TenantContextError);

    await expect(
      dbA.patient.update({
        where: { id: patientA.id },
        data: { clinicId: clinicBId },
      })
    ).rejects.toThrow(TenantContextError);

    // Append-only models reject update and delete.
    const audit = await dbA.auditLog.create({
      data: {
        clinicId: clinicAId,
        actorUserId: userAId,
        actorSource: "MANUAL",
        action: "TEST_ACTION",
        entityType: "Patient",
        entityId: patientA.id,
      },
    });

    await expect(
      dbA.auditLog.update({
        where: { id: audit.id },
        data: { action: "MUTATED" },
      })
    ).rejects.toThrow(TenantContextError);

    await expect(dbA.auditLog.delete({ where: { id: audit.id } })).rejects.toThrow(
      TenantContextError
    );

    // MessageEvent allows updating attention fields only, forbids replyText update and delete.
    const event = await dbA.messageEvent.create({
      data: {
        clinicId: clinicAId,
        patientId: patientA.id,
        direction: "INBOUND",
        providerEventId: `evt-msg-${runSuffix}`,
        eventType: "TEXT_REPLY",
        replyText: "Original text",
        needsAttention: true,
        occurredAt: new Date("2027-02-01T10:00:00.000Z"),
      },
    });

    await expect(
      dbA.messageEvent.update({
        where: { id: event.id },
        data: { replyText: "Tampered text" },
      })
    ).rejects.toThrow(TenantContextError);

    await expect(dbA.messageEvent.delete({ where: { id: event.id } })).rejects.toThrow(
      TenantContextError
    );

    const resolved = await dbA.messageEvent.update({
      where: { id: event.id },
      data: {
        needsAttention: false,
        attentionResolvedAt: new Date("2027-02-01T11:00:00.000Z"),
        attentionResolvedByUserId: userAId,
      },
    });
    expect(resolved.needsAttention).toBe(false);
  });

  it("AC-5: unique and partial unique constraints enforce workflow idempotency", async () => {
    const dbA = getTenantDb(ctxA);
    const patient = await dbA.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Idempotency Patient",
        phoneE164: "+201099000010",
      },
    });

    const startsAt = new Date("2027-02-02T10:00:00.000Z");
    const appointment = await dbA.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patient.id,
        startsAt,
        source: "IMPORT",
      },
    });

    // Duplicate (clinicId, patientId, startsAt) appointment raises P2002.
    await expect(
      dbA.appointment.create({
        data: {
          clinicId: clinicAId,
          patientId: patient.id,
          startsAt,
          source: "IMPORT",
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });

    // Scheduled reminder idempotency (partial unique index where is_manual_resend = false).
    const sendDate = toClinicLocalDate(startsAt, "Africa/Cairo");
    await dbA.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: appointment.id,
        patientId: patient.id,
        templateName: "reminder_ar",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: new Date("2027-02-01T16:00:00.000Z"),
        sendDate,
        isManualResend: false,
      },
    });

    await expect(
      dbA.reminder.create({
        data: {
          clinicId: clinicAId,
          appointmentId: appointment.id,
          patientId: patient.id,
          templateName: "reminder_ar",
          templateVersion: "v1",
          language: "AR",
          scheduledFor: new Date("2027-02-01T16:05:00.000Z"),
          sendDate,
          isManualResend: false,
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });

    // Manual resend succeeds alongside the scheduled reminder.
    const manualResend = await dbA.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: appointment.id,
        patientId: patient.id,
        templateName: "reminder_ar",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: new Date("2027-02-01T17:00:00.000Z"),
        sendDate,
        isManualResend: true,
      },
    });
    expect(manualResend.isManualResend).toBe(true);

    // Duplicate MessageEvent.providerEventId raises P2002.
    await dbA.messageEvent.create({
      data: {
        clinicId: clinicAId,
        direction: "INBOUND",
        providerEventId: `dup-evt-${runSuffix}`,
        eventType: "DELIVERED",
        occurredAt: new Date("2027-02-01T16:01:00.000Z"),
      },
    });
    await expect(
      dbA.messageEvent.create({
        data: {
          clinicId: clinicAId,
          direction: "INBOUND",
          providerEventId: `dup-evt-${runSuffix}`,
          eventType: "DELIVERED",
          occurredAt: new Date("2027-02-01T16:01:00.000Z"),
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });

    // Open LOW_STOCK partial unique index prevents two open alerts for same material/recipient.
    const materialId = randomUUID();
    await dbA.notification.create({
      data: {
        clinicId: clinicAId,
        recipientUserId: userAId,
        type: "LOW_STOCK",
        title: "Low stock #1",
        relatedEntityType: "Material",
        relatedEntityId: materialId,
        dedupeKey: `low-1-${runSuffix}`,
        status: "OPEN",
      },
    });
    await expect(
      dbA.notification.create({
        data: {
          clinicId: clinicAId,
          recipientUserId: userAId,
          type: "LOW_STOCK",
          title: "Low stock #2",
          relatedEntityType: "Material",
          relatedEntityId: materialId,
          dedupeKey: `low-2-${runSuffix}`,
          status: "OPEN",
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });

    // Daily insurer chase task dedup on (clinicId, approvalRequestId, chaseDate).
    const insurer = await dbA.insurer.create({
      data: {
        clinicId: clinicAId,
        name: `Insurer ${runSuffix}`,
        contactChannel: "portal",
        defaultTurnaroundHours: 48,
      },
    });
    const approval = await dbA.approvalRequest.create({
      data: {
        clinicId: clinicAId,
        patientId: patient.id,
        insurerId: insurer.id,
        serviceCode: "D2740",
        requestedAt: new Date("2027-02-01T08:00:00.000Z"),
        promisedTurnaroundHours: 48,
      },
    });
    const chaseDate = toClinicLocalDate(
      new Date("2027-02-03T10:00:00.000Z"),
      "Africa/Cairo"
    );
    await dbA.approvalChaseTask.create({
      data: {
        clinicId: clinicAId,
        approvalRequestId: approval.id,
        chaseDate,
      },
    });
    await expect(
      dbA.approvalChaseTask.create({
        data: {
          clinicId: clinicAId,
          approvalRequestId: approval.id,
          chaseDate,
        },
      })
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("AC-6: patient anonymization + tombstone works atomically and RESTRICT blocks deleting materials with history", async () => {
    const dbA = getTenantDb(ctxA);
    const rawPhone = "+201099000020";
    const patient = await dbA.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "To Anonymize",
        phoneE164: rawPhone,
      },
    });

    // Anonymize patient and write HMAC tombstone in one transaction.
    const now = new Date();
    const phoneHash = hashPhoneForTombstone(clinicAId, rawPhone);
    const [anonymized, tombstone] = await dbA.$transaction(async (tx) => {
      const updated = await tx.patient.update({
        where: { id: patient.id },
        data: {
          fullName: "Deleted Patient",
          phoneE164: null,
          operationalNotes: null,
          messagingOptedOut: true,
          messagingOptedOutAt: now,
          anonymizedAt: now,
        },
      });
      const createdTombstone = await tx.phoneTombstone.create({
        data: {
          clinicId: clinicAId,
          phoneHash,
          reason: "PATIENT_DELETED",
          tombstonedByUserId: userAId,
        },
      });
      return [updated, createdTombstone] as const;
    });

    expect(anonymized.phoneE164).toBeNull();
    expect(anonymized.anonymizedAt).not.toBeNull();
    expect(tombstone.phoneHash).toBe(phoneHash);

    // Hard-deleting a Material with a StockMovement fails with RESTRICT (P2003).
    const material = await dbA.material.create({
      data: {
        clinicId: clinicAId,
        name: `Gauze ${runSuffix}`,
        unit: "BOX",
        onHandQuantity: 5,
      },
    });
    await dbA.stockMovement.create({
      data: {
        clinicId: clinicAId,
        materialId: material.id,
        movementType: "PURCHASE_IN",
        quantityDelta: 5,
        resultingOnHand: 5,
        reason: "Initial stock",
        actorUserId: userAId,
        occurredAt: new Date(),
      },
    });

    await expect(
      dbA.material.delete({ where: { id: material.id } })
    ).rejects.toMatchObject({ code: "P2003" });
  });

  it("AC-7: PostgreSQL CHECK constraints reject invalid domain values", async () => {
    const dbA = getTenantDb(ctxA);
    const patient = await dbA.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Check Constraint Patient",
        phoneE164: "+201099000030",
      },
    });

    // Non-anonymized patient with null phone fails CHECK.
    await expect(
      dbA.patient.create({
        data: {
          clinicId: clinicAId,
          fullName: "Missing Phone",
          phoneE164: null,
          anonymizedAt: null,
        },
      })
    ).rejects.toThrow(/23514.*patients_phone_or_anonymized_check/);

    // Appointment with endsAt <= startsAt fails CHECK.
    await expect(
      dbA.appointment.create({
        data: {
          clinicId: clinicAId,
          patientId: patient.id,
          startsAt: new Date("2027-02-04T10:00:00.000Z"),
          endsAt: new Date("2027-02-04T09:30:00.000Z"),
        },
      })
    ).rejects.toThrow(/23514.*appointments_ends_after_starts_check/);

    // Zero quantityDelta on StockMovement fails CHECK.
    const material = await dbA.material.create({
      data: {
        clinicId: clinicAId,
        name: `Syringe ${runSuffix}`,
        unit: "PIECE",
      },
    });
    await expect(
      dbA.stockMovement.create({
        data: {
          clinicId: clinicAId,
          materialId: material.id,
          movementType: "COUNT_CORRECTION",
          quantityDelta: 0,
          resultingOnHand: 0,
          reason: "Zero test",
          actorUserId: userAId,
          occurredAt: new Date(),
        },
      })
    ).rejects.toThrow(/23514.*stock_movements_quantity_delta_nonzero_check/);

    // Negative unitPriceMinor fails CHECK.
    const supplier = await dbA.supplier.create({
      data: {
        clinicId: clinicAId,
        name: `Supplier ${runSuffix}`,
      },
    });
    await expect(
      dbA.materialPriceObservation.create({
        data: {
          clinicId: clinicAId,
          materialId: material.id,
          supplierId: supplier.id,
          unitPriceMinor: -100,
          unitPriced: "box",
          observedAt: toClinicLocalDate(new Date()),
          sourceType: "INVOICE",
          sourceReference: "INV-NEG",
          createdByUserId: userAId,
        },
      })
    ).rejects.toThrow(/23514.*material_price_observations_unit_price_minor_check/);

    // REJECTED ApprovalRequest without closeReason fails CHECK.
    const insurer = await dbA.insurer.create({
      data: {
        clinicId: clinicAId,
        name: `Check Insurer ${runSuffix}`,
        contactChannel: "email",
        defaultTurnaroundHours: 24,
      },
    });
    await expect(
      dbA.approvalRequest.create({
        data: {
          clinicId: clinicAId,
          patientId: patient.id,
          insurerId: insurer.id,
          serviceCode: "D1110",
          requestedAt: new Date(),
          promisedTurnaroundHours: 24,
          status: "REJECTED",
          closedAt: new Date(),
          closeReason: "   ",
        },
      })
    ).rejects.toThrow(/23514.*approval_requests_close_reason_required_check/);
  });

  it("AC-8: running seedDemoClinic twice is idempotent and matches expected fixture counts", async () => {
    await seedDemoClinic(systemDb);
    await seedDemoClinic(systemDb);

    const demoClinic = await systemDb.clinic.findUniqueOrThrow({
      where: { id: DEMO_IDS.clinic },
    });
    expect(demoClinic.isDemo).toBe(true);

    const [
      patientCount,
      appointmentCount,
      reminderCount,
      materialCount,
      supplierCount,
      insurerCount,
      approvalCount,
      materials,
    ] = await Promise.all([
      systemDb.patient.count({ where: { clinicId: DEMO_IDS.clinic } }),
      systemDb.appointment.count({ where: { clinicId: DEMO_IDS.clinic } }),
      systemDb.reminder.count({ where: { clinicId: DEMO_IDS.clinic } }),
      systemDb.material.count({ where: { clinicId: DEMO_IDS.clinic } }),
      systemDb.supplier.count({ where: { clinicId: DEMO_IDS.clinic } }),
      systemDb.insurer.count({ where: { clinicId: DEMO_IDS.clinic } }),
      systemDb.approvalRequest.count({ where: { clinicId: DEMO_IDS.clinic } }),
      systemDb.material.findMany({
        where: { clinicId: DEMO_IDS.clinic },
        include: { stockMovements: true },
      }),
    ]);

    expect(patientCount).toBe(6);
    expect(appointmentCount).toBe(8);
    expect(reminderCount).toBe(8);
    expect(materialCount).toBe(2);
    expect(supplierCount).toBe(2);
    expect(insurerCount).toBe(2);
    expect(approvalCount).toBe(2);

    // Verify Material.onHandQuantity equals SUM(StockMovement.quantityDelta).
    for (const mat of materials) {
      const sum = mat.stockMovements.reduce(
        (acc, movement) => acc + movement.quantityDelta,
        0
      );
      expect(mat.onHandQuantity).toBe(sum);
    }
  });
});
