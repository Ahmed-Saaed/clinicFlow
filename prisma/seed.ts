import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { hashPhoneForTombstone } from "../src/server/lib/phone";
import {
  addDaysToCairoDateString,
  CLINIC_TIMEZONE,
  getTodayCairoDateString,
  nowUtc,
  parseCairoDateTime,
  toClinicLocalDate,
} from "../src/server/lib/time";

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
  patient4: "00000000-0000-4000-8000-000000000104",
  patient5: "00000000-0000-4000-8000-000000000105",
  patient6: "00000000-0000-4000-8000-000000000106",
  consent1: "00000000-0000-4000-8000-000000000111",
  consent2: "00000000-0000-4000-8000-000000000112",
  consent3: "00000000-0000-4000-8000-000000000113",
  consent4: "00000000-0000-4000-8000-000000000114",
  consent5: "00000000-0000-4000-8000-000000000115",
  consent6: "00000000-0000-4000-8000-000000000116",
  tombstone1: "00000000-0000-4000-8000-000000000121",
  doctor1: "00000000-0000-4000-8000-000000000201",
  doctor2: "00000000-0000-4000-8000-000000000202",
  appointment1: "00000000-0000-4000-8000-000000000211",
  appointment2: "00000000-0000-4000-8000-000000000212",
  appointment3: "00000000-0000-4000-8000-000000000213",
  appointment4: "00000000-0000-4000-8000-000000000214",
  appointment5: "00000000-0000-4000-8000-000000000215",
  appointment6: "00000000-0000-4000-8000-000000000216",
  appointment7: "00000000-0000-4000-8000-000000000217",
  appointment8: "00000000-0000-4000-8000-000000000218",
  reminder1: "00000000-0000-4000-8000-000000000221",
  reminder2: "00000000-0000-4000-8000-000000000222",
  reminder3: "00000000-0000-4000-8000-000000000223",
  reminder4: "00000000-0000-4000-8000-000000000224",
  reminder5: "00000000-0000-4000-8000-000000000225",
  reminder6: "00000000-0000-4000-8000-000000000226",
  reminder7: "00000000-0000-4000-8000-000000000227",
  reminder8: "00000000-0000-4000-8000-000000000228",
  messageEvent1: "00000000-0000-4000-8000-000000000231",
  messageEvent2: "00000000-0000-4000-8000-000000000232",
  messageEvent3: "00000000-0000-4000-8000-000000000233",
  messageEvent4: "00000000-0000-4000-8000-000000000234",
  messageEvent5: "00000000-0000-4000-8000-000000000235",
  messageEvent6: "00000000-0000-4000-8000-000000000236",
  messageEvent7: "00000000-0000-4000-8000-000000000237",
  material1: "00000000-0000-4000-8000-000000000301",
  material2: "00000000-0000-4000-8000-000000000302",
  supplier1: "00000000-0000-4000-8000-000000000311",
  supplier2: "00000000-0000-4000-8000-000000000312",
  stockMovement1: "00000000-0000-4000-8000-000000000321",
  stockMovement2: "00000000-0000-4000-8000-000000000322",
  stockMovement3: "00000000-0000-4000-8000-000000000323",
  priceObs1: "00000000-0000-4000-8000-000000000331",
  priceObs2: "00000000-0000-4000-8000-000000000332",
  priceObs3: "00000000-0000-4000-8000-000000000333",
  priceObs4: "00000000-0000-4000-8000-000000000334",
  priceAlertRuleDefault: "00000000-0000-4000-8000-000000000341",
  notificationLowStock: "00000000-0000-4000-8000-000000000351",
  notificationPriceChange: "00000000-0000-4000-8000-000000000352",
  insurer1: "00000000-0000-4000-8000-000000000401",
  insurer2: "00000000-0000-4000-8000-000000000402",
  approval1: "00000000-0000-4000-8000-000000000411",
  approval2: "00000000-0000-4000-8000-000000000412",
  chaseTask1: "00000000-0000-4000-8000-000000000421",
} as const;

export interface SeedDemoClinicOptions {
  /**
   * Reference UTC timestamp used to anchor Today/Tomorrow Cairo dates.
   * Defaults to `nowUtc()`. Automated tests can pass a fixed UTC instant for
   * deterministic assertions.
   */
  anchorDateUtc?: Date;
  /**
   * Skips the `ALLOW_PROD_SEED` CLI guard when invoked from an authorized
   * runtime demo reset (`POST /api/demo/reset` or the nightly Inngest cron)
   * where `DEMO_SANDBOX_ENABLED` has already been verified.
   */
  skipProductionCheck?: boolean;
}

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
 * Arabic and English fixture records anchored relative to `Africa/Cairo` today
 * and tomorrow, covering Desk workflows, 7-day Measurement history, and all
 * five operational domains with zero real patient data.
 */
export async function seedDemoClinic(
  prisma: PrismaClient,
  options: SeedDemoClinicOptions = {}
): Promise<void> {
  if (!options.skipProductionCheck) {
    assertSeedAllowed();
  }

  const anchorUtc = options.anchorDateUtc ?? nowUtc();
  const todayCairo = getTodayCairoDateString(anchorUtc, CLINIC_TIMEZONE);
  const tomorrowCairo = addDaysToCairoDateString(todayCairo, 1);
  const yesterdayCairo = addDaysToCairoDateString(todayCairo, -1);
  const threeDaysAgoCairo = addDaysToCairoDateString(todayCairo, -3);
  const fourDaysAgoCairo = addDaysToCairoDateString(todayCairo, -4);
  const fiveDaysAgoCairo = addDaysToCairoDateString(todayCairo, -5);

  // Today appointments (Cairo local times converted accurately to UTC).
  const appt1StartsAt = parseCairoDateTime(todayCairo, "10:00", CLINIC_TIMEZONE);
  const appt1EndsAt = parseCairoDateTime(todayCairo, "10:30", CLINIC_TIMEZONE);
  const appt2StartsAt = parseCairoDateTime(todayCairo, "11:30", CLINIC_TIMEZONE);
  const appt2EndsAt = parseCairoDateTime(todayCairo, "12:00", CLINIC_TIMEZONE);
  const appt3StartsAt = parseCairoDateTime(todayCairo, "14:00", CLINIC_TIMEZONE);
  const appt3EndsAt = parseCairoDateTime(todayCairo, "14:30", CLINIC_TIMEZONE);
  const appt4StartsAt = parseCairoDateTime(todayCairo, "16:00", CLINIC_TIMEZONE);
  const appt4EndsAt = parseCairoDateTime(todayCairo, "16:30", CLINIC_TIMEZONE);

  // Tomorrow appointments (future slots ready for interactive resends and confirms).
  const appt5StartsAt = parseCairoDateTime(tomorrowCairo, "12:00", CLINIC_TIMEZONE);
  const appt5EndsAt = parseCairoDateTime(tomorrowCairo, "12:30", CLINIC_TIMEZONE);
  const appt6StartsAt = parseCairoDateTime(tomorrowCairo, "15:00", CLINIC_TIMEZONE);
  const appt6EndsAt = parseCairoDateTime(tomorrowCairo, "15:30", CLINIC_TIMEZONE);
  const appt7StartsAt = parseCairoDateTime(tomorrowCairo, "17:30", CLINIC_TIMEZONE);

  // Historical appointment within the last 7 days for Measurement trend coverage.
  const appt8StartsAt = parseCairoDateTime(threeDaysAgoCairo, "13:00", CLINIC_TIMEZONE);
  const appt8EndsAt = parseCairoDateTime(threeDaysAgoCairo, "13:30", CLINIC_TIMEZONE);

  // Reminder dispatch timestamps and clinic local send dates.
  const todayReminderSentAt = parseCairoDateTime(
    yesterdayCairo,
    "18:00",
    CLINIC_TIMEZONE
  );
  const tomorrowReminderSentAt = parseCairoDateTime(
    todayCairo,
    "09:00",
    CLINIC_TIMEZONE
  );
  const histReminderSentAt = parseCairoDateTime(
    fourDaysAgoCairo,
    "18:00",
    CLINIC_TIMEZONE
  );

  const todaySendDate = toClinicLocalDate(appt1StartsAt, CLINIC_TIMEZONE);
  const tomorrowSendDate = toClinicLocalDate(appt5StartsAt, CLINIC_TIMEZONE);
  const histSendDate = toClinicLocalDate(appt8StartsAt, CLINIC_TIMEZONE);

  const priceObservedDate = toClinicLocalDate(
    parseCairoDateTime(fiveDaysAgoCairo, "12:00", CLINIC_TIMEZONE),
    CLINIC_TIMEZONE
  );
  const chaseDate = toClinicLocalDate(
    parseCairoDateTime(yesterdayCairo, "11:00", CLINIC_TIMEZONE),
    CLINIC_TIMEZONE
  );

  // Tier 0: Demo clinic and fictional staff user accounts.
  await Promise.all([
    prisma.clinic.upsert({
      where: { id: DEMO_IDS.clinic },
      update: {
        name: "Al-Noor Dental Clinic (Demo) · عيادة النور التجريبية",
        slug: "al-noor-demo-clinic",
        defaultCurrency: "EGP",
        timezone: CLINIC_TIMEZONE,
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
        timezone: CLINIC_TIMEZONE,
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
        metadata: { isDemo: true, dateCairo: todayCairo },
      },
    }),
    prisma.patient.upsert({
      where: { id: DEMO_IDS.patient1 },
      update: {
        fullName: "أحمد محمود (تجريبي)",
        phoneE164: "+201000000101",
        preferredLocale: "AR",
        operationalNotes: "Prefers morning slots",
        messagingOptedOut: false,
      },
      create: {
        id: DEMO_IDS.patient1,
        clinicId: DEMO_IDS.clinic,
        fullName: "أحمد محمود (تجريبي)",
        phoneE164: "+201000000101",
        preferredLocale: "AR",
        operationalNotes: "Prefers morning slots",
      },
    }),
    prisma.patient.upsert({
      where: { id: DEMO_IDS.patient2 },
      update: {
        fullName: "Mona Hassan (Demo)",
        phoneE164: "+201000000102",
        preferredLocale: "EN",
        messagingOptedOut: false,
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
        messagingOptedOut: false,
      },
      create: {
        id: DEMO_IDS.patient3,
        clinicId: DEMO_IDS.clinic,
        fullName: "سارة إبراهيم (تجريبي)",
        phoneE164: "+201000000103",
        preferredLocale: "AR",
      },
    }),
    prisma.patient.upsert({
      where: { id: DEMO_IDS.patient4 },
      update: {
        fullName: "عمر خالد (تجريبي)",
        phoneE164: "+201000000104",
        preferredLocale: "AR",
        messagingOptedOut: false,
      },
      create: {
        id: DEMO_IDS.patient4,
        clinicId: DEMO_IDS.clinic,
        fullName: "عمر خالد (تجريبي)",
        phoneE164: "+201000000104",
        preferredLocale: "AR",
      },
    }),
    prisma.patient.upsert({
      where: { id: DEMO_IDS.patient5 },
      update: {
        fullName: "Youssef Adel (Demo)",
        phoneE164: "+201000000105",
        preferredLocale: "EN",
        messagingOptedOut: false,
      },
      create: {
        id: DEMO_IDS.patient5,
        clinicId: DEMO_IDS.clinic,
        fullName: "Youssef Adel (Demo)",
        phoneE164: "+201000000105",
        preferredLocale: "EN",
      },
    }),
    prisma.patient.upsert({
      where: { id: DEMO_IDS.patient6 },
      update: {
        fullName: "نور الهدى علي (تجريبي)",
        phoneE164: "+201000000106",
        preferredLocale: "AR",
        messagingOptedOut: false,
      },
      create: {
        id: DEMO_IDS.patient6,
        clinicId: DEMO_IDS.clinic,
        fullName: "نور الهدى علي (تجريبي)",
        phoneE164: "+201000000106",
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

  // Tier 3: Consents, appointments (Today, Tomorrow, and 7-day history), stock, prices, approvals.
  await Promise.all([
    ...[
      { id: DEMO_IDS.consent1, patientId: DEMO_IDS.patient1 },
      { id: DEMO_IDS.consent2, patientId: DEMO_IDS.patient2 },
      { id: DEMO_IDS.consent3, patientId: DEMO_IDS.patient3 },
      { id: DEMO_IDS.consent4, patientId: DEMO_IDS.patient4 },
      { id: DEMO_IDS.consent5, patientId: DEMO_IDS.patient5 },
      { id: DEMO_IDS.consent6, patientId: DEMO_IDS.patient6 },
    ].map((consent) =>
      prisma.patientConsent.upsert({
        where: { id: consent.id },
        update: { granted: true },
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
        startsAt: appt1StartsAt,
        endsAt: appt1EndsAt,
        status: "SEEN",
        statusChangedAt: appt1EndsAt,
        statusChangedByUserId: DEMO_IDS.deskUser,
        statusChangeSource: "MANUAL",
        lastManualResendAt: null,
      },
      create: {
        id: DEMO_IDS.appointment1,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient1,
        doctorId: DEMO_IDS.doctor1,
        branchName: "Maadi · المعادي",
        startsAt: appt1StartsAt,
        endsAt: appt1EndsAt,
        status: "SEEN",
        source: "IMPORT",
        statusChangedAt: appt1EndsAt,
        statusChangedByUserId: DEMO_IDS.deskUser,
        statusChangeSource: "MANUAL",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment2 },
      update: {
        startsAt: appt2StartsAt,
        endsAt: appt2EndsAt,
        status: "CONFIRMED",
        statusChangedAt: new Date(todayReminderSentAt.getTime() + 15 * 60_000),
        statusChangeSource: "WEBHOOK",
        lastManualResendAt: null,
      },
      create: {
        id: DEMO_IDS.appointment2,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient2,
        doctorId: DEMO_IDS.doctor2,
        branchName: "Nasr City · مدينة نصر",
        startsAt: appt2StartsAt,
        endsAt: appt2EndsAt,
        status: "CONFIRMED",
        source: "MANUAL",
        statusChangedAt: new Date(todayReminderSentAt.getTime() + 15 * 60_000),
        statusChangeSource: "WEBHOOK",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment3 },
      update: {
        startsAt: appt3StartsAt,
        endsAt: appt3EndsAt,
        status: "BOOKED",
        statusChangedAt: null,
        statusChangedByUserId: null,
        statusChangeSource: null,
        lastManualResendAt: null,
      },
      create: {
        id: DEMO_IDS.appointment3,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient3,
        doctorId: DEMO_IDS.doctor1,
        branchName: "Maadi · المعادي",
        startsAt: appt3StartsAt,
        endsAt: appt3EndsAt,
        status: "BOOKED",
        source: "IMPORT",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment4 },
      update: {
        startsAt: appt4StartsAt,
        endsAt: appt4EndsAt,
        status: "NO_SHOW",
        statusChangedAt: appt4EndsAt,
        statusChangedByUserId: DEMO_IDS.deskUser,
        statusChangeSource: "MANUAL",
        lastManualResendAt: null,
      },
      create: {
        id: DEMO_IDS.appointment4,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient4,
        doctorId: DEMO_IDS.doctor2,
        branchName: "Nasr City · مدينة نصر",
        startsAt: appt4StartsAt,
        endsAt: appt4EndsAt,
        status: "NO_SHOW",
        source: "MANUAL",
        statusChangedAt: appt4EndsAt,
        statusChangedByUserId: DEMO_IDS.deskUser,
        statusChangeSource: "MANUAL",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment5 },
      update: {
        startsAt: appt5StartsAt,
        endsAt: appt5EndsAt,
        status: "CONFIRMED",
        statusChangedAt: new Date(tomorrowReminderSentAt.getTime() + 12 * 60_000),
        statusChangeSource: "WEBHOOK",
        lastManualResendAt: null,
      },
      create: {
        id: DEMO_IDS.appointment5,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient5,
        doctorId: DEMO_IDS.doctor1,
        branchName: "Maadi · المعادي",
        startsAt: appt5StartsAt,
        endsAt: appt5EndsAt,
        status: "CONFIRMED",
        source: "IMPORT",
        statusChangedAt: new Date(tomorrowReminderSentAt.getTime() + 12 * 60_000),
        statusChangeSource: "WEBHOOK",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment6 },
      update: {
        startsAt: appt6StartsAt,
        endsAt: appt6EndsAt,
        status: "BOOKED",
        statusChangedAt: null,
        statusChangedByUserId: null,
        statusChangeSource: null,
        lastManualResendAt: null,
      },
      create: {
        id: DEMO_IDS.appointment6,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient6,
        doctorId: DEMO_IDS.doctor2,
        branchName: "Nasr City · مدينة نصر",
        startsAt: appt6StartsAt,
        endsAt: appt6EndsAt,
        status: "BOOKED",
        source: "MANUAL",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment7 },
      update: {
        startsAt: appt7StartsAt,
        endsAt: null,
        status: "CANCELLED",
        statusChangedAt: new Date(tomorrowReminderSentAt.getTime() + 30 * 60_000),
        statusChangeSource: "WEBHOOK",
        lastManualResendAt: null,
      },
      create: {
        id: DEMO_IDS.appointment7,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient1,
        doctorId: DEMO_IDS.doctor1,
        branchName: "Maadi · المعادي",
        startsAt: appt7StartsAt,
        status: "CANCELLED",
        source: "IMPORT",
        statusChangedAt: new Date(tomorrowReminderSentAt.getTime() + 30 * 60_000),
        statusChangeSource: "WEBHOOK",
      },
    }),
    prisma.appointment.upsert({
      where: { id: DEMO_IDS.appointment8 },
      update: {
        startsAt: appt8StartsAt,
        endsAt: appt8EndsAt,
        status: "SEEN",
        statusChangedAt: appt8EndsAt,
        statusChangedByUserId: DEMO_IDS.deskUser,
        statusChangeSource: "MANUAL",
        lastManualResendAt: null,
      },
      create: {
        id: DEMO_IDS.appointment8,
        clinicId: DEMO_IDS.clinic,
        patientId: DEMO_IDS.patient2,
        doctorId: DEMO_IDS.doctor2,
        branchName: "Nasr City · مدينة نصر",
        startsAt: appt8StartsAt,
        endsAt: appt8EndsAt,
        status: "SEEN",
        source: "IMPORT",
        statusChangedAt: appt8EndsAt,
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
        occurredAt: parseCairoDateTime(fiveDaysAgoCairo, "11:00", CLINIC_TIMEZONE),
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
        occurredAt: parseCairoDateTime(yesterdayCairo, "17:00", CLINIC_TIMEZONE),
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
        occurredAt: parseCairoDateTime(fourDaysAgoCairo, "13:00", CLINIC_TIMEZONE),
      },
    }),
    prisma.materialPriceObservation.upsert({
      where: { id: DEMO_IDS.priceObs1 },
      update: { observedAt: priceObservedDate },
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
      update: { observedAt: priceObservedDate },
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
    prisma.materialPriceObservation.upsert({
      where: { id: DEMO_IDS.priceObs3 },
      update: {
        observedAt: toClinicLocalDate(
          parseCairoDateTime(yesterdayCairo, "12:00", CLINIC_TIMEZONE),
          CLINIC_TIMEZONE
        ),
      },
      create: {
        id: DEMO_IDS.priceObs3,
        clinicId: DEMO_IDS.clinic,
        materialId: DEMO_IDS.material1,
        supplierId: DEMO_IDS.supplier2,
        unitPriceMinor: 47500,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "syringe",
        observedAt: toClinicLocalDate(
          parseCairoDateTime(yesterdayCairo, "12:00", CLINIC_TIMEZONE),
          CLINIC_TIMEZONE
        ),
        sourceType: "QUOTE",
        sourceReference: "QT-DEMO-2027-029",
        createdByUserId: DEMO_IDS.ownerUser,
      },
    }),
    prisma.materialPriceObservation.upsert({
      where: { id: DEMO_IDS.priceObs4 },
      update: {
        observedAt: toClinicLocalDate(
          parseCairoDateTime(todayCairo, "12:00", CLINIC_TIMEZONE),
          CLINIC_TIMEZONE
        ),
      },
      create: {
        id: DEMO_IDS.priceObs4,
        clinicId: DEMO_IDS.clinic,
        materialId: DEMO_IDS.material1,
        supplierId: DEMO_IDS.supplier1,
        unitPriceMinor: 51750,
        currencyCode: "EGP",
        quantityPriced: 1,
        unitPriced: "syringe",
        observedAt: toClinicLocalDate(
          parseCairoDateTime(todayCairo, "12:00", CLINIC_TIMEZONE),
          CLINIC_TIMEZONE
        ),
        sourceType: "INVOICE",
        sourceReference: "INV-DEMO-2027-042",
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
    prisma.notification.upsert({
      where: { id: DEMO_IDS.notificationPriceChange },
      update: {},
      create: {
        id: DEMO_IDS.notificationPriceChange,
        clinicId: DEMO_IDS.clinic,
        recipientUserId: DEMO_IDS.ownerUser,
        type: "PRICE_CHANGE",
        title: "Composite Resin Syringe",
        payload: {
          materialId: DEMO_IDS.material1,
          materialName: "Composite Resin Syringe",
          supplierId: DEMO_IDS.supplier1,
          supplierName: "Cairo Dental Supply Co.",
          observationId: DEMO_IDS.priceObs4,
          unitPriceMinor: 51750,
          priorUnitPriceMinor: 45000,
          absoluteChangeMinor: 6750,
          percentageChange: 15,
          currencyCode: "EGP",
          quantityPriced: 1,
          unitPriced: "syringe",
          observedAt: todayCairo,
          sourceType: "INVOICE",
          sourceReference: "INV-DEMO-2027-042",
          ruleId: DEMO_IDS.priceAlertRuleDefault,
          direction: "INCREASE",
          thresholdPercent: 10,
        },
        relatedEntityType: "material_price_observation",
        relatedEntityId: DEMO_IDS.priceObs4,
        dedupeKey: `price-change:${DEMO_IDS.priceObs4}:${DEMO_IDS.priceAlertRuleDefault}:${DEMO_IDS.ownerUser}`,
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
        requestedAt: parseCairoDateTime(fourDaysAgoCairo, "10:00", CLINIC_TIMEZONE),
        promisedTurnaroundHours: 48,
        insurerReference: "NC-2027-8841",
        status: "CHASING",
        nextChaseAt: parseCairoDateTime(yesterdayCairo, "11:00", CLINIC_TIMEZONE),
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
        requestedAt: parseCairoDateTime(fiveDaysAgoCairo, "12:00", CLINIC_TIMEZONE),
        promisedTurnaroundHours: 72,
        insurerReference: "AM-2027-5520",
        status: "APPROVED",
        closedAt: parseCairoDateTime(threeDaysAgoCairo, "14:00", CLINIC_TIMEZONE),
        closedByUserId: DEMO_IDS.deskUser,
      },
    }),
  ]);

  // Tier 4: Reminders (spanning READ, DELIVERED, and FAILED) and daily chase tasks.
  await Promise.all([
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder1 },
      update: {
        scheduledFor: todayReminderSentAt,
        sendDate: todaySendDate,
        sentAt: todayReminderSentAt,
        status: "READ",
        failureCode: null,
      },
      create: {
        id: DEMO_IDS.reminder1,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment1,
        patientId: DEMO_IDS.patient1,
        templateName: "appointment_reminder_ar",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: todayReminderSentAt,
        sendDate: todaySendDate,
        sentAt: todayReminderSentAt,
        providerMessageId: "wamid.demo.reminder.001",
        status: "READ",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder2 },
      update: {
        scheduledFor: todayReminderSentAt,
        sendDate: todaySendDate,
        sentAt: todayReminderSentAt,
        status: "DELIVERED",
        failureCode: null,
      },
      create: {
        id: DEMO_IDS.reminder2,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment2,
        patientId: DEMO_IDS.patient2,
        templateName: "appointment_reminder_en",
        templateVersion: "v1",
        language: "EN",
        scheduledFor: todayReminderSentAt,
        sendDate: todaySendDate,
        sentAt: todayReminderSentAt,
        providerMessageId: "wamid.demo.reminder.002",
        status: "DELIVERED",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder3 },
      update: {
        scheduledFor: todayReminderSentAt,
        sendDate: todaySendDate,
        sentAt: null,
        status: "FAILED",
        failureCode: "131026",
      },
      create: {
        id: DEMO_IDS.reminder3,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment3,
        patientId: DEMO_IDS.patient3,
        templateName: "appointment_reminder_ar",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: todayReminderSentAt,
        sendDate: todaySendDate,
        sentAt: null,
        providerMessageId: "wamid.demo.reminder.003",
        status: "FAILED",
        failureCode: "131026",
        isManualResend: false,
        attemptCount: 2,
      },
    }),
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder4 },
      update: {
        scheduledFor: todayReminderSentAt,
        sendDate: todaySendDate,
        sentAt: todayReminderSentAt,
        status: "DELIVERED",
        failureCode: null,
      },
      create: {
        id: DEMO_IDS.reminder4,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment4,
        patientId: DEMO_IDS.patient4,
        templateName: "appointment_reminder_ar",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: todayReminderSentAt,
        sendDate: todaySendDate,
        sentAt: todayReminderSentAt,
        providerMessageId: "wamid.demo.reminder.004",
        status: "DELIVERED",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder5 },
      update: {
        scheduledFor: tomorrowReminderSentAt,
        sendDate: tomorrowSendDate,
        sentAt: tomorrowReminderSentAt,
        status: "READ",
        failureCode: null,
      },
      create: {
        id: DEMO_IDS.reminder5,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment5,
        patientId: DEMO_IDS.patient5,
        templateName: "appointment_reminder_en",
        templateVersion: "v1",
        language: "EN",
        scheduledFor: tomorrowReminderSentAt,
        sendDate: tomorrowSendDate,
        sentAt: tomorrowReminderSentAt,
        providerMessageId: "wamid.demo.reminder.005",
        status: "READ",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder6 },
      update: {
        scheduledFor: tomorrowReminderSentAt,
        sendDate: tomorrowSendDate,
        sentAt: tomorrowReminderSentAt,
        status: "DELIVERED",
        failureCode: null,
      },
      create: {
        id: DEMO_IDS.reminder6,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment6,
        patientId: DEMO_IDS.patient6,
        templateName: "appointment_reminder_ar",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: tomorrowReminderSentAt,
        sendDate: tomorrowSendDate,
        sentAt: tomorrowReminderSentAt,
        providerMessageId: "wamid.demo.reminder.006",
        status: "DELIVERED",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder7 },
      update: {
        scheduledFor: tomorrowReminderSentAt,
        sendDate: tomorrowSendDate,
        sentAt: tomorrowReminderSentAt,
        status: "READ",
        failureCode: null,
      },
      create: {
        id: DEMO_IDS.reminder7,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment7,
        patientId: DEMO_IDS.patient1,
        templateName: "appointment_reminder_ar",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: tomorrowReminderSentAt,
        sendDate: tomorrowSendDate,
        sentAt: tomorrowReminderSentAt,
        providerMessageId: "wamid.demo.reminder.007",
        status: "READ",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.reminder.upsert({
      where: { id: DEMO_IDS.reminder8 },
      update: {
        scheduledFor: histReminderSentAt,
        sendDate: histSendDate,
        sentAt: histReminderSentAt,
        status: "READ",
        failureCode: null,
      },
      create: {
        id: DEMO_IDS.reminder8,
        clinicId: DEMO_IDS.clinic,
        appointmentId: DEMO_IDS.appointment8,
        patientId: DEMO_IDS.patient2,
        templateName: "appointment_reminder_en",
        templateVersion: "v1",
        language: "EN",
        scheduledFor: histReminderSentAt,
        sendDate: histSendDate,
        sentAt: histReminderSentAt,
        providerMessageId: "wamid.demo.reminder.008",
        status: "READ",
        isManualResend: false,
        attemptCount: 1,
      },
    }),
    prisma.approvalChaseTask.upsert({
      where: { id: DEMO_IDS.chaseTask1 },
      update: { chaseDate },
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

  // Tier 5: Inbound and failure message events referencing seeded reminders,
  // including two open Needs Attention free-text replies (Arabic + English).
  await Promise.all([
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent1 },
      update: {
        occurredAt: new Date(todayReminderSentAt.getTime() + 10 * 60_000),
      },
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
        occurredAt: new Date(todayReminderSentAt.getTime() + 10 * 60_000),
      },
    }),
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent2 },
      update: {
        replyText: "Can we move 30 minutes later please?",
        needsAttention: true,
        attentionResolvedAt: null,
        attentionResolvedByUserId: null,
        occurredAt: new Date(todayReminderSentAt.getTime() + 25 * 60_000),
      },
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
        occurredAt: new Date(todayReminderSentAt.getTime() + 25 * 60_000),
      },
    }),
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent3 },
      update: {
        occurredAt: new Date(todayReminderSentAt.getTime() + 2 * 60_000),
      },
      create: {
        id: DEMO_IDS.messageEvent3,
        clinicId: DEMO_IDS.clinic,
        reminderId: DEMO_IDS.reminder3,
        appointmentId: DEMO_IDS.appointment3,
        patientId: DEMO_IDS.patient3,
        direction: "OUTBOUND",
        providerMessageId: "wamid.demo.reminder.003",
        providerEventId: "wamid.demo.outbound.failed.003",
        eventType: "FAILED",
        needsAttention: false,
        payloadRedacted: { errorCode: "131026" },
        occurredAt: new Date(todayReminderSentAt.getTime() + 2 * 60_000),
      },
    }),
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent4 },
      update: {
        occurredAt: new Date(tomorrowReminderSentAt.getTime() + 12 * 60_000),
      },
      create: {
        id: DEMO_IDS.messageEvent4,
        clinicId: DEMO_IDS.clinic,
        reminderId: DEMO_IDS.reminder5,
        appointmentId: DEMO_IDS.appointment5,
        patientId: DEMO_IDS.patient5,
        direction: "INBOUND",
        providerMessageId: "wamid.demo.reminder.005",
        providerEventId: "wamid.demo.inbound.confirm.005",
        eventType: "BUTTON_CONFIRM",
        needsAttention: false,
        payloadRedacted: { buttonId: "confirm" },
        occurredAt: new Date(tomorrowReminderSentAt.getTime() + 12 * 60_000),
      },
    }),
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent5 },
      update: {
        replyText: "هل ممكن أجي بدري نص ساعة؟",
        needsAttention: true,
        attentionResolvedAt: null,
        attentionResolvedByUserId: null,
        occurredAt: new Date(tomorrowReminderSentAt.getTime() + 20 * 60_000),
      },
      create: {
        id: DEMO_IDS.messageEvent5,
        clinicId: DEMO_IDS.clinic,
        reminderId: DEMO_IDS.reminder6,
        appointmentId: DEMO_IDS.appointment6,
        patientId: DEMO_IDS.patient6,
        direction: "INBOUND",
        providerMessageId: "wamid.demo.reminder.006",
        providerEventId: "wamid.demo.inbound.text.006",
        eventType: "TEXT_REPLY",
        replyText: "هل ممكن أجي بدري نص ساعة؟",
        needsAttention: true,
        payloadRedacted: { type: "text" },
        occurredAt: new Date(tomorrowReminderSentAt.getTime() + 20 * 60_000),
      },
    }),
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent6 },
      update: {
        occurredAt: new Date(tomorrowReminderSentAt.getTime() + 30 * 60_000),
      },
      create: {
        id: DEMO_IDS.messageEvent6,
        clinicId: DEMO_IDS.clinic,
        reminderId: DEMO_IDS.reminder7,
        appointmentId: DEMO_IDS.appointment7,
        patientId: DEMO_IDS.patient1,
        direction: "INBOUND",
        providerMessageId: "wamid.demo.reminder.007",
        providerEventId: "wamid.demo.inbound.cancel.007",
        eventType: "BUTTON_CANCEL",
        needsAttention: false,
        payloadRedacted: { buttonId: "cancel" },
        occurredAt: new Date(tomorrowReminderSentAt.getTime() + 30 * 60_000),
      },
    }),
    prisma.messageEvent.upsert({
      where: { id: DEMO_IDS.messageEvent7 },
      update: {
        occurredAt: new Date(histReminderSentAt.getTime() + 18 * 60_000),
      },
      create: {
        id: DEMO_IDS.messageEvent7,
        clinicId: DEMO_IDS.clinic,
        reminderId: DEMO_IDS.reminder8,
        appointmentId: DEMO_IDS.appointment8,
        patientId: DEMO_IDS.patient2,
        direction: "INBOUND",
        providerMessageId: "wamid.demo.reminder.008",
        providerEventId: "wamid.demo.inbound.confirm.008",
        eventType: "BUTTON_CONFIRM",
        needsAttention: false,
        payloadRedacted: { buttonId: "confirm" },
        occurredAt: new Date(histReminderSentAt.getTime() + 18 * 60_000),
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
