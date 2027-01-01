import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { hashPhoneForTombstone } from "../src/server/lib/phone";
import { toClinicLocalDate } from "../src/server/lib/time";

/**
 * Default password for local/test demo accounts when `DEMO_USER_PASSWORD` is
 * not set. Blocked in production by `assertSeedAllowed()`.
 */
export const DEFAULT_DEMO_PASSWORD = "ClinicFlowDemo!2026";

/**
 * Deterministic UUIDs for the fictional ClinicFlow sandbox demo clinic.
 *
 * Fixed IDs make `seedDemoClinic()` completely idempotent: running the seed
 * repeatedly produces the exact same clinic and fixture counts with zero
 * duplicates and zero real patient data.
 */
export const DEMO_IDS = {
  clinic: "00000000-0000-4000-8000-000000000001",
  ownerUser: "00000000-0000-4000-8000-000000000011",
  deskUser: "00000000-0000-4000-8000-000000000012",
  ownerAccount: "00000000-0000-4000-8000-000000000015",
  deskAccount: "00000000-0000-4000-8000-000000000016",
  ownerMembership: "00000000-0000-4000-8000-000000000021",
  deskMembership: "00000000-0000-4000-8000-000000000022",
  auditSeed: "00000000-0000-4000-8000-000000000031",
  patient1: "00000000-0000-4000-8000-000000000101",
  patient2: "00000000-0000-4000-8000-000000000102",
  patient3: "00000000-0000-4000-8000-000000000103",
  consent1: "00000000-0000-4000-8000-000000000111",
  consent2: "00000000-0000-4000-8000-000000000112",
  consent3: "00000000-0000-4000-8000-000000000113",
  tombstone1: "00000000-0000-4000-8000-000000000121",
  doctor1: "00000000-0000-4000-8000-000000000201",
  doctor2: "00000000-0000-4000-8000-000000000202",
  appointment1: "00000000-0000-4000-8000-000000000211",
  appointment2: "00000000-0000-4000-8000-000000000212",
  appointment3: "00000000-0000-4000-8000-000000000213",
  reminder1: "00000000-0000-4000-8000-000000000221",
  reminder2: "00000000-0000-4000-8000-000000000222",
  messageEvent1: "00000000-0000-4000-8000-000000000231",
  messageEvent2: "00000000-0000-4000-8000-000000000232",
  material1: "00000000-0000-4000-8000-000000000301",
  material2: "00000000-0000-4000-8000-000000000302",
  supplier1: "00000000-0000-4000-8000-000000000311",
  supplier2: "00000000-0000-4000-8000-000000000312",
  stockMovement1: "00000000-0000-4000-8000-000000000321",
  stockMovement2: "00000000-0000-4000-8000-000000000322",
  stockMovement3: "00000000-0000-4000-8000-000000000323",
  priceObs1: "00000000-0000-4000-8000-000000000331",
  priceObs2: "00000000-0000-4000-8000-000000000332",
  priceAlertRuleDefault: "00000000-0000-4000-8000-000000000341",
  notificationLowStock: "00000000-0000-4000-8000-000000000351",
  insurer1: "00000000-0000-4000-8000-000000000401",
  insurer2: "00000000-0000-4000-8000-000000000402",
  approval1: "00000000-0000-4000-8000-000000000411",
  approval2: "00000000-0000-4000-8000-000000000412",
  chaseTask1: "00000000-0000-4000-8000-000000000421",
} as const;

/**
 * Refuses to run the demo seed against a production environment unless the
 * operator explicitly sets `ALLOW_PROD_SEED=true`.
 */
export function assertSeedAllowed(): void {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_PROD_SEED !== "true") {
    throw new Error(
      "Refusing to run demo seed in production. Set ALLOW_PROD_SEED=true to override."
    );
  }
}

/**
 * Populates one clearly flagged fictional demo clinic (`isDemo = true`) with
 * Arabic and English fixture records across all five operational domains.
 */
export async function seedDemoClinic(prisma: PrismaClient): Promise<void> {
  assertSeedAllowed();

  // Fixed UTC anchor timestamps so every run produces deterministic dates.
  const appt1StartsAt = new Date("2027-01-10T10:00:00.000Z"); // 12:00 PM Cairo
  const appt1EndsAt = new Date("2027-01-10T10:30:00.000Z");
  const appt2StartsAt = new Date("2027-01-10T12:00:00.000Z"); // 02:00 PM Cairo
  const appt2EndsAt = new Date("2027-01-10T12:30:00.000Z");
  const appt3StartsAt = new Date("2027-01-11T15:00:00.000Z"); // 05:00 PM Cairo
  const reminderScheduledFor = new Date("2027-01-09T16:00:00.000Z"); // 06:00 PM Cairo
  const reminderSendDate = toClinicLocalDate(appt1StartsAt, "Africa/Cairo");
  const priceObservedDate = toClinicLocalDate(
    new Date("2027-01-05T10:00:00.000Z"),
    "Africa/Cairo"
  );
  const chaseDate = toClinicLocalDate(
    new Date("2027-01-09T09:00:00.000Z"),
    "Africa/Cairo"
  );

  // Tier 0: Demo clinic and fictional staff user accounts.
  await Promise.all([
    prisma.clinic.upsert({
      where: { id: DEMO_IDS.clinic },
      update: {
        name: "Al-Noor Dental Clinic (Demo) · عيادة النور التجريبية",
        slug: "al-noor-demo-clinic",
        defaultCurrency: "EGP",
        timezone: "Africa/Cairo",
        defaultLocale: "AR",
        reminderSendHour: 18,
        allowNegativeStock: false,
        defaultLowStockThreshold: 5,
        isDemo: true,
      },
      create: {
        id: DEMO_IDS.clinic,
        name: "Al-Noor Dental Clinic (Demo) · عيادة النور التجريبية",
        slug: "al-noor-demo-clinic",
        defaultCurrency: "EGP",
        timezone: "Africa/Cairo",
        defaultLocale: "AR",
        reminderSendHour: 18,
        allowNegativeStock: false,
        defaultLowStockThreshold: 5,
        isDemo: true,
      },
    }),
    prisma.user.upsert({
      where: { id: DEMO_IDS.ownerUser },
      update: {
        email: "owner.demo@clinicflow.example",
        emailVerified: true,
        displayName: "Dr. Karim Mansour (Demo)",
        status: "ACTIVE",
      },
      create: {
        id: DEMO_IDS.ownerUser,
        email: "owner.demo@clinicflow.example",
        emailVerified: true,
        displayName: "Dr. Karim Mansour (Demo)",
        status: "ACTIVE",
      },
    }),
    prisma.user.upsert({
      where: { id: DEMO_IDS.deskUser },
      update: {
        email: "desk.demo@clinicflow.example",
        emailVerified: true,
        displayName: "Nadia El-Sayed (Demo)",
        status: "ACTIVE",
      },
      create: {
        id: DEMO_IDS.deskUser,
        email: "desk.demo@clinicflow.example",
        emailVerified: true,
        displayName: "Nadia El-Sayed (Demo)",
        status: "ACTIVE",
      },
    }),
  ]);

  // Tier 1: Credential accounts and clinic staff memberships.
  const demoPassword = process.env.DEMO_USER_PASSWORD?.trim() || DEFAULT_DEMO_PASSWORD;
  const demoPasswordHash = await hashPassword(demoPassword);

  await Promise.all([
    prisma.account.upsert({
      where: {
        providerId_accountId: {
          providerId: "credential",
          accountId: DEMO_IDS.ownerUser,
        },
      },
      update: {
        password: demoPasswordHash,
      },
      create: {
        id: DEMO_IDS.ownerAccount,
        providerId: "credential",
        accountId: DEMO_IDS.ownerUser,
        userId: DEMO_IDS.ownerUser,
        password: demoPasswordHash,
      },
    }),
    prisma.account.upsert({
      where: {
        providerId_accountId: {
          providerId: "credential",
          accountId: DEMO_IDS.deskUser,
        },
      },
      update: {
        password: demoPasswordHash,
      },
      create: {
        id: DEMO_IDS.deskAccount,
        providerId: "credential",
        accountId: DEMO_IDS.deskUser,
        userId: DEMO_IDS.deskUser,
        password: demoPasswordHash,
      },
    }),
    prisma.clinicMembership.upsert({
      where: { id: DEMO_IDS.ownerMembership },
      update: {
        role: "OWNER",
        permissions: [],
        active: true,
      },
      create: {
        id: DEMO_IDS.ownerMembership,
        clinicId: DEMO_IDS.clinic,
        userId: DEMO_IDS.ownerUser,
        role: "OWNER",
        permissions: [],
        active: true,
      },
    }),
    prisma.clinicMembership.upsert({
      where: { id: DEMO_IDS.deskMembership },
      update: {
        role: "DESK",
        permissions: [],
        active: true,
      },
      create: {
        id: DEMO_IDS.deskMembership,
        clinicId: DEMO_IDS.clinic,
        userId: DEMO_IDS.deskUser,
        role: "DESK",
        permissions: [],
        active: true,
      },
    }),
  ]);

  const demoTombstoneHash = hashPhoneForTombstone(DEMO_IDS.clinic, "+201000000199");

  // Tier 2: Entities depending only on clinic and memberships.
  await Promise.all([
    prisma.auditLog.upsert({
      where: { id: DEMO_IDS.auditSeed },
      update: {},
      create: {
        id: DEMO_IDS.auditSeed,
        clinicId: DEMO_IDS.clinic,
        actorUserId: DEMO_IDS.ownerUser,
        actorSource: "JOB",
        action: "DEMO_CLINIC_SEEDED",
        entityType: "Clinic",
        entityId: DEMO_IDS.clinic,
        metadata: { isDemo: true },
      },
    }),
    prisma.patient.upsert({
      where: { id: DEMO_IDS.patient1 },
      update: {
        fullName: "أحمد محمود (تجريبي)",
        phoneE164: "+201000000101",
        preferredLocale: "AR",
        operationalNotes: "Prefers afternoon slots",
      },
      create: {
        id: DEMO_IDS.patient1,
        clinicId: DEMO_IDS.clinic,
        fullName: "أحمد محمود (تجريبي)",
        phoneE164: "+201000000101",
        preferredLocale: "AR",
        operationalNotes: "Prefers afternoon slots",
      },
    }),
    prisma.patient.upsert({
      where: { id: DEMO_IDS.patient2 },
      update: {
        fullName: "Mona Hassan (Demo)",
        phoneE164: "+201000000102",
        preferredLocale: "EN",
      },
      create: {
        id: DEMO_IDS.patient2,
        clinicId: DEMO_IDS.clinic,
        fullName: "Mona Hassan (Demo)",
        phoneE164: "+201000000102",
        preferredLocale: "EN",
      },
    }),
    prisma.patient.upsert({
      where: { id: DEMO_IDS.patient3 },
      update: {
        fullName: "سارة إبراهيم (تجريبي)",
        phoneE164: "+201000000103",
        preferredLocale: "AR",
      },
      create: {
        id: DEMO_IDS.patient3,
        clinicId: DEMO_IDS.clinic,
        fullName: "سارة إبراهيم (تجريبي)",
        phoneE164: "+201000000103",
        preferredLocale: "AR",
      },
    }),
    prisma.phoneTombstone.upsert({
      where: { id: DEMO_IDS.tombstone1 },
      update: {
        phoneHash: demoTombstoneHash,
      },
      create: {
        id: DEMO_IDS.tombstone1,
        clinicId: DEMO_IDS.clinic,
        phoneHash: demoTombstoneHash,
        reason: "PATIENT_DELETED",
        tombstonedByUserId: DEMO_IDS.ownerUser,
      },
    }),
    prisma.doctor.upsert({
      where: { id: DEMO_IDS.doctor1 },
      update: {
        displayName: "د. كريم منصور",
        branchName: "Maadi · المعادي",
        active: true,
      },
      create: {
        id: DEMO_IDS.doctor1,
        clinicId: DEMO_IDS.clinic,
        displayName: "د. كريم منصور",
        branchName: "Maadi · المعادي",
        active: true,
      },
    }),
    prisma.doctor.upsert({
      where: { id: DEMO_IDS.doctor2 },
      update: {
        displayName: "Dr. Salma Hassanein",
        branchName: "Nasr City · مدينة نصر",
        active: true,
      },
      create: {
        id: DEMO_IDS.doctor2,
        clinicId: DEMO_IDS.clinic,
        displayName: "Dr. Salma Hassanein",
        branchName: "Nasr City · مدينة نصر",
        active: true,
      },
    }),
    prisma.material.upsert({
      where: { id: DEMO_IDS.material1 },
      update: {
        onHandQuantity: 3,
        lowStockThreshold: 5,
      },
      create: {
        id: DEMO_IDS.material1,
        clinicId: DEMO_IDS.clinic,
        name: "Composite Resin Syringe · كمبوزيت حشو",
        category: "Restorative",
        unit: "PIECE",
        lowStockThreshold: 5,
        onHandQuantity: 3,
      },
    }),
    prisma.material.upsert({
      where: { id: DEMO_IDS.material2 },
      update: {
        onHandQuantity: 12,
        lowStockThreshold: 4,
      },
      create: {
        id: DEMO_IDS.material2,
        clinicId: DEMO_IDS.clinic,
        name: "Nitrile Gloves (Box of 100) · قفازات فحص",
        category: "Disposables",
        unit: "BOX",
        lowStockThreshold: 4,
        onHandQuantity: 12,
      },
    }),
    prisma.supplier.upsert({
      where: { id: DEMO_IDS.supplier1 },
      update: {
        name: "Cairo Dental Supply (Demo)",
        phoneE164: "+201000000301",
      },
      create: {
        id: DEMO_IDS.supplier1,
        clinicId: DEMO_IDS.clinic,
        name: "Cairo Dental Supply (Demo)",
        phoneE164: "+201000000301",
        notes: "Next-day delivery in Greater Cairo",
      },
    }),
    prisma.supplier.upsert({
      where: { id: DEMO_IDS.supplier2 },
      update: {
        name: "Delta Med Traders (Demo)",
        phoneE164: "+201000000302",
      },
      create: {
        id: DEMO_IDS.supplier2,
        clinicId: DEMO_IDS.clinic,
        name: "Delta Med Traders (Demo)",
        phoneE164: "+201000000302",
      },
    }),
    prisma.materialPriceAlertRule.upsert({
      where: { id: DEMO_IDS.priceAlertRuleDefault },
      update: {
        direction: "INCREASE",
        thresholdPercent: 10.0,
        enabled: true,
      },
      create: {
        id: DEMO_IDS.priceAlertRuleDefault,
        clinicId: DEMO_IDS.clinic,
        materialId: null,
        direction: "INCREASE",
        thresholdPercent: 10.0,
        enabled: true,
      },
    }),
    prisma.insurer.upsert({
      where: { id: DEMO_IDS.insurer1 },
      update: {
        name: "Nile Care Health (Demo)",
        contactChannel: "portal + hotline 19001",
        defaultTurnaroundHours: 48,
        active: true,
      },
      create: {
        id: DEMO_IDS.insurer1,
        clinicId: DEMO_IDS.clinic,
        name: "Nile Care Health (Demo)",
        contactChannel: "portal + hotline 19001",
        portalUrl: "https://portal.nilecare.example",
        defaultTurnaroundHours: 48,
        active: true,
      },
    }),
    prisma.insurer.upsert({
      where: { id: DEMO_IDS.insurer2 },
      update: {
        name: "Al-Ahly Med Insurance (Demo)",
        contactChannel: "approvals@alahlymed.example",
        defaultTurnaroundHours: 72,
        active: true,
      },
      create: {
        id: DEMO_IDS.insurer2,
        clinicId: DEMO_IDS.clinic,
        name: "Al-Ahly Med Insurance (Demo)",
        contactChannel: "approvals@alahlymed.example",
        defaultTurnaroundHours: 72,
        active: true,
      },
    }),
  ]);

  // Tier 3: Consents, appointments, stock movements, price observations, notifications, approvals.
  await Promise.all([
    ...[
      { id: DEMO_IDS.consent1, patientId: DEMO_IDS.patient1 },
      { id: DEMO_IDS.consent2, patientId: DEMO_IDS.patient2 },
      { id: DEMO_IDS.consent3, patientId: DEMO_IDS.patient3 },
    ].map((consent) =>
      prisma.patientConsent.upsert({
        where: { id: consent.id },
        update: {},
        create: {
          id: consent.id,
          clinicId: DEMO_IDS.clinic,
          patientId: consent.patientId,
          purpose: "APPOINTMENT_ADMIN",
          granted: true,
          source: "DESK_MANUAL",
          recordedByUserId: DEMO_IDS.deskUser,
        },
      })
    ),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment1 },
      update: {
        status: "CONFIRMED",
        statusChangeSource: "WEBHOOK",
      },
      create: {
        id: DEMO_IDS.appointment1,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient1,
        doctorId: DEMO_IDS.doctor1,
        branchName: "Maadi · المعادي",
        startsAt: appt1StartsAt,
        endsAt: appt1EndsAt,
        status: "CONFIRMED",
        source: "IMPORT",
        statusChangedAt: new Date("2027-01-09T16:15:00.000Z"),
        statusChangeSource: "WEBHOOK",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment2 },
      update: {
        status: "BOOKED",
      },
      create: {
        id: DEMO_IDS.appointment2,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient2,
        doctorId: DEMO_IDS.doctor2,
        branchName: "Nasr City · مدينة نصر",
        startsAt: appt2StartsAt,
        endsAt: appt2EndsAt,
        status: "BOOKED",
        source: "MANUAL",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment3 },
      update: {
        status: "CANCELLED",
      },
      create: {
        id: DEMO_IDS.appointment3,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient3,
        doctorId: DEMO_IDS.doctor1,
        branchName: "Maadi · المعادي",
        startsAt: appt3StartsAt,
        status: "CANCELLED",
        source: "IMPORT",
        statusChangedAt: new Date("2027-01-09T17:00:00.000Z"),
        statusChangedByUserId: DEMO_IDS.deskUser,
        statusChangeSource: "MANUAL",
      },
    }),
    prisma.stockMovement.upsert({
      where: { id: DEMO_IDS.stockMovement1 },
      update: {},
      create: {
        id: DEMO_IDS.stockMovement1,
        clinicId: DEMO_IDS.clinic,
        materialId: DEMO_IDS.material1,
        movementType: "PURCHASE_IN",
        quantityDelta: 8,
        resultingOnHand: 8,
        reason: "Initial demo stock purchase",
        actorUserId: DEMO_IDS.ownerUser,
        occurredAt: new Date("2027-01-04T09:00:00.000Z"),
      },
    }),
    prisma.stockMovement.upsert({
      where: { id: DEMO_IDS.stockMovement2 },
      update: {},
      create: {
        id: DEMO_IDS.stockMovement2,
        clinicId: DEMO_IDS.clinic,
        materialId: DEMO_IDS.material1,
        movementType: "USE_OUT",
        quantityDelta: -5,
        resultingOnHand: 3,
        reason: "Weekly chair consumption",
        actorUserId: DEMO_IDS.deskUser,
        occurredAt: new Date("2027-01-08T15:00:00.000Z"),
      },
    }),
    prisma.stockMovement.upsert({
      where: { id: DEMO_IDS.stockMovement3 },
      update: {},
      create: {
        id: DEMO_IDS.stockMovement3,
        clinicId: DEMO_IDS.clinic,
        materialId: DEMO_IDS.material2,
        movementType: "PURCHASE_IN",
        quantityDelta: 12,
        resultingOnHand: 12,
        reason: "Monthly consumables delivery",
        actorUserId: DEMO_IDS.ownerUser,
        occurredAt: new Date("2027-01-05T11:00:00.000Z"),
      },
    }),
    prisma.materialPriceObservation.upsert({
      where: { id: DEMO_IDS.priceObs1 },
      update: {},
      create: {
        id: DEMO_IDS.priceObs1,
        clinicId: DEMO_IDS.clinic,
        materialId: DEMO_IDS.material1,
        supplierId: DEMO_IDS.supplier1,
        unitPriceMinor: 45000,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "syringe",
        observedAt: priceObservedDate,
        sourceType: "INVOICE",
        sourceReference: "INV-DEMO-2027-001",
        createdByUserId: DEMO_IDS.ownerUser,
      },
    }),
    prisma.materialPriceObservation.upsert({
      where: { id: DEMO_IDS.priceObs2 },
      update: {},
      create: {
        id: DEMO_IDS.priceObs2,
        clinicId: DEMO_IDS.clinic,
        materialId: DEMO_IDS.material2,
        supplierId: DEMO_IDS.supplier2,
        unitPriceMinor: 22000,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "box of 100",
        observedAt: priceObservedDate,
        sourceType: "QUOTE",
        sourceReference: "QT-DEMO-2027-014",
        createdByUserId: DEMO_IDS.ownerUser,
      },
    }),
    prisma.notification.upsert({
      where: { id: DEMO_IDS.notificationLowStock },
      update: {},
      create: {
        id: DEMO_IDS.notificationLowStock,
        clinicId: DEMO_IDS.clinic,
        recipientUserId: DEMO_IDS.ownerUser,
        type: "LOW_STOCK",
        title: "Low stock: Composite Resin Syringe (3 remaining)",
        payload: {
          materialId: DEMO_IDS.material1,
          onHandQuantity: 3,
          threshold: 5,
        },
        relatedEntityType: "Material",
        relatedEntityId: DEMO_IDS.material1,
        dedupeKey: `low_stock:${DEMO_IDS.material1}:${DEMO_IDS.stockMovement2}:${DEMO_IDS.ownerUser}`,
        status: "OPEN",
      },
    }),
    prisma.approvalRequest.upsert({
      where: { id: DEMO_IDS.approval1 },
      update: {
        status: "CHASING",
      },
      create: {
        id: DEMO_IDS.approval1,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient1,
        insurerId: DEMO_IDS.insurer1,
        serviceCode: "D2740",
        requestedAt: new Date("2027-01-06T08:00:00.000Z"),
        promisedTurnaroundHours: 48,
        insurerReference: "NC-2027-8841",
        status: "CHASING",
        nextChaseAt: new Date("2027-01-09T09:00:00.000Z"),
      },
    }),
    prisma.approvalRequest.upsert({
      where: { id: DEMO_IDS.approval2 },
      update: {
        status: "APPROVED",
      },
      create: {
        id: DEMO_IDS.approval2,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient2,
        insurerId: DEMO_IDS.insurer2,
        serviceCode: "D3310",
        requestedAt: new Date("2027-01-04T10:00:00.000Z"),
        promisedTurnaroundHours: 72,
        insurerReference: "AM-2027-5520",
        status: "APPROVED",
        closedAt: new Date("2027-01-06T12:00:00.000Z"),
        closedByUserId: DEMO_IDS.deskUser,
      },
    }),
  ]);

  // Tier 4: Reminders and daily chase tasks.
  await Promise.all([
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder1 },
      update: {
        status: "READ",
      },
      create: {
        id: DEMO_IDS.reminder1,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment1,
        patientId: DEMO_IDS.patient1,
        templateName: "appointment_reminder_ar",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: reminderScheduledFor,
        sendDate: reminderSendDate,
        sentAt: reminderScheduledFor,
        providerMessageId: "wamid.demo.reminder.001",
        status: "READ",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder2 },
      update: {
        status: "DELIVERED",
      },
      create: {
        id: DEMO_IDS.reminder2,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment2,
        patientId: DEMO_IDS.patient2,
        templateName: "appointment_reminder_en",
        templateVersion: "v1",
        language: "EN",
        scheduledFor: reminderScheduledFor,
        sendDate: reminderSendDate,
        sentAt: reminderScheduledFor,
        providerMessageId: "wamid.demo.reminder.002",
        status: "DELIVERED",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.approvalChaseTask.upsert({
      where: { id: DEMO_IDS.chaseTask1 },
      update: {},
      create: {
        id: DEMO_IDS.chaseTask1,
        clinicId: DEMO_IDS.clinic,
        approvalRequestId: DEMO_IDS.approval1,
        chaseDate,
        channel: "phone",
        insurerReference: "NC-2027-8841",
        status: "OPEN",
        assignedUserId: DEMO_IDS.deskUser,
      },
    }),
  ]);

  // Tier 5: Inbound message events referencing seeded reminders.
  await Promise.all([
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent1 },
      update: {},
      create: {
        id: DEMO_IDS.messageEvent1,
        clinicId: DEMO_IDS.clinic,
        reminderId: DEMO_IDS.reminder1,
        appointmentId: DEMO_IDS.appointment1,
        patientId: DEMO_IDS.patient1,
        direction: "INBOUND",
        providerMessageId: "wamid.demo.reminder.001",
        providerEventId: "wamid.demo.inbound.confirm.001",
        eventType: "BUTTON_CONFIRM",
        needsAttention: false,
        payloadRedacted: { buttonId: "confirm" },
        occurredAt: new Date("2027-01-09T16:15:00.000Z"),
      },
    }),
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent2 },
      update: {},
      create: {
        id: DEMO_IDS.messageEvent2,
        clinicId: DEMO_IDS.clinic,
        reminderId: DEMO_IDS.reminder2,
        appointmentId: DEMO_IDS.appointment2,
        patientId: DEMO_IDS.patient2,
        direction: "INBOUND",
        providerMessageId: "wamid.demo.reminder.002",
        providerEventId: "wamid.demo.inbound.text.002",
        eventType: "TEXT_REPLY",
        replyText: "Can we move 30 minutes later please?",
        needsAttention: true,
        payloadRedacted: { type: "text" },
        occurredAt: new Date("2027-01-09T16:30:00.000Z"),
      },
    }),
  ]);
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await seedDemoClinic(prisma);
    console.log("Demo clinic seed completed cleanly.");
  } finally {
    await prisma.$disconnect();
  }
}

// Run main() only when executed directly via `tsx prisma/seed.ts` or `prisma db seed`.
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  main().catch((error: unknown) => {
    console.error("Failed to seed demo clinic:", error);
    process.exit(1);
  });
}
