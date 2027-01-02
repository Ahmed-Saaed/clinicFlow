import { TZDate } from "@date-fns/tz";
import {
  Prisma,
  type AppointmentStatus,
  type Locale,
  type Reminder,
  type ReminderStatus,
} from "@prisma/client";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { getTenantDb, type TenantDb } from "@/server/db/tenant";
import {
  getWhatsAppProvider,
  TransientProviderError,
  WhatsAppProviderError,
} from "@/server/integrations/whatsapp";
import { getWhatsAppProviderEnv } from "@/server/lib/env";
import { ConflictError, NotFoundError, RateLimitError } from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import { hashPhoneForTombstone } from "@/server/lib/phone";
import {
  addDaysToCairoDateString,
  CLINIC_TIMEZONE,
  getCairoDayBounds,
  getTodayCairoDateString,
  nowUtc,
  toClinicLocalDate,
} from "@/server/lib/time";
import {
  APPOINTMENT_REMINDER_TEMPLATE_NAME,
  APPOINTMENT_REMINDER_TEMPLATE_VERSION,
  renderAppointmentReminderTemplate,
  type TemplateButton,
} from "@/server/lib/whatsapp-templates";

/**
 * Canonical skip reasons persisted on `Reminder.skipReason` when a patient
 * or appointment is ineligible for an outbound reminder.
 */
export type ReminderSkipReason =
  | "PATIENT_ANONYMIZED"
  | "PATIENT_ARCHIVED"
  | "OPTED_OUT"
  | "PHONE_TOMBSTONED"
  | "PHONE_MISSING"
  | "APPOINTMENT_CANCELLED";

export interface EligibilityCheckResult {
  eligible: boolean;
  skipReason: ReminderSkipReason | null;
}

export interface OpaqueReminderSendEvent {
  clinicId: string;
  reminderId: string;
  appointmentId: string;
}

export interface ScheduledBatchResult {
  currentCairoHour: number;
  clinicsProcessed: number;
  enqueued: number;
  duplicateSkipped: number;
  eligibilitySkipped: number;
  eventsToDispatch: OpaqueReminderSendEvent[];
}

export interface DispatchReminderResult {
  status:
    | "SENT"
    | "SKIPPED"
    | "CANCELLED"
    | "ALREADY_PROCESSED"
    | "CONCURRENT_CLAIM_SKIPPED"
    | "IGNORED";
  providerMessageId?: string;
  skipReason?: ReminderSkipReason | null;
  currentStatus?: ReminderStatus;
}

export interface ReminderPreviewResult {
  templateName: string;
  templateVersion: string;
  language: Locale;
  bodyText: string;
  buttons: readonly [TemplateButton, TemplateButton];
  eligible: boolean;
  skipReason: ReminderSkipReason | null;
}

export const MANUAL_RESEND_COOLDOWN_MS = 60 * 60 * 1000;

const CLOSED_APPOINTMENT_STATUSES = new Set<AppointmentStatus>([
  "CANCELLED",
  "NO_SHOW",
  "SEEN",
]);

/**
 * Monotonic progression rank for outbound delivery statuses.
 * Used when reconciling early inbound status webhooks that arrived before
 * the outbound send committed its `providerMessageId`.
 */
const DELIVERY_STATUS_RANK: Readonly<Partial<Record<ReminderStatus, number>>> = {
  SCHEDULED: 0,
  SENT: 1,
  DELIVERED: 2,
  READ: 3,
};

function isPrismaUniqueError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

/**
 * Checks whether a patient and appointment are eligible to receive a WhatsApp
 * reminder, applying strict deterministic precedence:
 *   1. PATIENT_ANONYMIZED
 *   2. PATIENT_ARCHIVED
 *   3. OPTED_OUT
 *   4. PHONE_MISSING
 *   5. PHONE_TOMBSTONED (clinic-scoped keyed HMAC lookup)
 *   6. APPOINTMENT_CANCELLED (non-BOOKED for scheduled sends; closed for manual)
 */
export async function evaluateReminderEligibility(
  tenantDb: TenantDb,
  params: {
    clinicId: string;
    patient: {
      anonymizedAt: Date | null;
      archivedAt: Date | null;
      messagingOptedOut: boolean;
      phoneE164: string | null;
    };
    appointment: {
      status: AppointmentStatus;
    };
    allowConfirmed?: boolean;
  }
): Promise<EligibilityCheckResult> {
  const { clinicId, patient, appointment, allowConfirmed = false } = params;

  if (patient.anonymizedAt !== null) {
    return { eligible: false, skipReason: "PATIENT_ANONYMIZED" };
  }

  if (patient.archivedAt !== null) {
    return { eligible: false, skipReason: "PATIENT_ARCHIVED" };
  }

  if (patient.messagingOptedOut) {
    return { eligible: false, skipReason: "OPTED_OUT" };
  }

  if (!patient.phoneE164) {
    return { eligible: false, skipReason: "PHONE_MISSING" };
  }

  const phoneHash = hashPhoneForTombstone(clinicId, patient.phoneE164);
  const tombstone = await tenantDb.phoneTombstone.findUnique({
    where: {
      clinicId_phoneHash: {
        clinicId,
        phoneHash,
      },
    },
    select: { id: true },
  });

  if (tombstone) {
    return { eligible: false, skipReason: "PHONE_TOMBSTONED" };
  }

  if (allowConfirmed) {
    if (CLOSED_APPOINTMENT_STATUSES.has(appointment.status)) {
      return { eligible: false, skipReason: "APPOINTMENT_CANCELLED" };
    }
  } else if (appointment.status !== "BOOKED") {
    return { eligible: false, skipReason: "APPOINTMENT_CANCELLED" };
  }

  return { eligible: true, skipReason: null };
}

/**
 * Creates deduplicated `REMINDER_FAILURE` in-app notifications for all active
 * `OWNER` and `DESK` members of the clinic.
 */
export async function createReminderFailureNotifications(
  tenantDb: TenantDb,
  params: {
    clinicId: string;
    clinicDefaultLocale: Locale;
    reminderId: string;
    appointmentId: string;
    failureCode: string;
    templateName: string;
  }
): Promise<number> {
  const recipients = await tenantDb.clinicMembership.findMany({
    where: {
      active: true,
      role: { in: ["OWNER", "DESK"] },
    },
    select: { userId: true },
  });

  if (recipients.length === 0) {
    return 0;
  }

  const title =
    params.clinicDefaultLocale === "AR"
      ? `فشل إرسال تذكير واتساب (${params.failureCode})`
      : `WhatsApp reminder failed (${params.failureCode})`;

  const created = await tenantDb.notification.createMany({
    data: recipients.map((member) => ({
      clinicId: params.clinicId,
      recipientUserId: member.userId,
      type: "REMINDER_FAILURE",
      title,
      payload: {
        appointmentId: params.appointmentId,
        failureCode: params.failureCode,
        templateName: params.templateName,
      },
      relatedEntityType: "reminder",
      relatedEntityId: params.reminderId,
      dedupeKey: `reminder_failure:${params.reminderId}:${member.userId}`,
      status: "OPEN",
    })),
    skipDuplicates: true,
  });

  return created.count;
}

/**
 * Records a terminal reminder failure: transitions `Reminder` from
 * `SCHEDULED` or `SENT` to `FAILED` (never downgrading `DELIVERED`/`READ`),
 * writes one deduplicated outbound `FAILED` `MessageEvent`, and notifies
 * active clinic `OWNER` and `DESK` staff.
 */
export async function recordTerminalReminderFailure(
  tenantDb: TenantDb,
  params: {
    clinicId: string;
    clinicDefaultLocale: Locale;
    reminderId: string;
    appointmentId: string;
    patientId: string;
    templateName: string;
    failureCode: string;
    providerMessageId?: string | null;
  }
): Promise<void> {
  await tenantDb.reminder.updateMany({
    where: {
      id: params.reminderId,
      status: { in: ["SCHEDULED", "SENT"] },
    },
    data: {
      status: "FAILED",
      failureCode: params.failureCode,
    },
  });

  await tenantDb.messageEvent.createMany({
    data: [
      {
        clinicId: params.clinicId,
        reminderId: params.reminderId,
        appointmentId: params.appointmentId,
        patientId: params.patientId,
        direction: "OUTBOUND",
        providerMessageId: params.providerMessageId ?? null,
        providerEventId: `outbound:${params.reminderId}:failed`,
        eventType: "FAILED",
        needsAttention: false,
        payloadRedacted: {
          messageType: "template",
          metaStatus: "failed",
          errorCode: params.failureCode,
        },
        occurredAt: nowUtc(),
      },
    ],
    skipDuplicates: true,
  });

  await createReminderFailureNotifications(tenantDb, {
    clinicId: params.clinicId,
    clinicDefaultLocale: params.clinicDefaultLocale,
    reminderId: params.reminderId,
    appointmentId: params.appointmentId,
    failureCode: params.failureCode,
    templateName: params.templateName,
  });
}

/**
 * Reconciles any early inbound Meta delivery status webhooks (`sent`,
 * `delivered`, `read`, `failed`) that arrived for `providerMessageId` before
 * the outbound send finished committing `Reminder.providerMessageId`.
 */
async function reconcileEarlyStatusEvents(
  tenantDb: TenantDb,
  params: {
    clinicId: string;
    clinicDefaultLocale: Locale;
    reminderId: string;
    appointmentId: string;
    patientId: string;
    templateName: string;
    providerMessageId: string;
  }
): Promise<void> {
  const earlyEvents = await tenantDb.messageEvent.findMany({
    where: {
      providerMessageId: params.providerMessageId,
      direction: "INBOUND",
      eventType: { in: ["SENT", "DELIVERED", "READ", "FAILED"] },
    },
    select: {
      eventType: true,
      payloadRedacted: true,
    },
  });

  if (earlyEvents.length === 0) {
    return;
  }

  let highestStatus: ReminderStatus = "SENT";
  let highestRank = DELIVERY_STATUS_RANK.SENT ?? 1;
  let failureCode: string | null = null;

  for (const event of earlyEvents) {
    if (event.eventType === "DELIVERED" || event.eventType === "READ") {
      const rank = DELIVERY_STATUS_RANK[event.eventType] ?? 0;
      if (rank > highestRank) {
        highestRank = rank;
        highestStatus = event.eventType;
      }
    } else if (event.eventType === "FAILED") {
      const payload = event.payloadRedacted as Record<string, unknown> | null;
      const code = payload?.errorCode;
      failureCode = typeof code === "string" && code.length > 0 ? code : "META_FAILED";
    }
  }

  if (highestRank > (DELIVERY_STATUS_RANK.SENT ?? 1)) {
    const allowedFrom: ReminderStatus[] =
      highestStatus === "READ"
        ? ["SCHEDULED", "SENT", "DELIVERED"]
        : ["SCHEDULED", "SENT"];

    await tenantDb.reminder.updateMany({
      where: {
        id: params.reminderId,
        status: { in: allowedFrom },
      },
      data: {
        status: highestStatus,
      },
    });
    return;
  }

  if (failureCode) {
    await recordTerminalReminderFailure(tenantDb, {
      clinicId: params.clinicId,
      clinicDefaultLocale: params.clinicDefaultLocale,
      reminderId: params.reminderId,
      appointmentId: params.appointmentId,
      patientId: params.patientId,
      templateName: params.templateName,
      failureCode,
      providerMessageId: params.providerMessageId,
    });
  }
}

/**
 * Hourly Cairo cron planner: finds non-demo clinics whose `reminderSendHour`
 * matches the current `Africa/Cairo` hour, scans tomorrow's `BOOKED`
 * appointments, creates at most one non-manual `Reminder` row per appointment
 * per send date, and returns opaque ID events to fan out to `reminders/send`.
 */
export async function prepareScheduledRemindersForHour(
  now: Date = nowUtc()
): Promise<ScheduledBatchResult> {
  const cairoNow = new TZDate(now, CLINIC_TIMEZONE);
  const currentCairoHour = cairoNow.getHours();

  const systemDb = getSystemDb();
  const clinics = await systemDb.clinic.findMany({
    where: {
      isDemo: false,
      whatsappPhoneNumberId: { not: null },
      reminderSendHour: currentCairoHour,
    },
    select: {
      id: true,
      timezone: true,
      defaultLocale: true,
    },
  });

  let totalEnqueued = 0;
  let totalDuplicateSkipped = 0;
  let totalEligibilitySkipped = 0;
  const eventsToDispatch: OpaqueReminderSendEvent[] = [];

  for (const clinic of clinics) {
    const tenantDb = getTenantDb({
      clinicId: clinic.id,
      userId: "system",
      role: "OPERATOR",
    });

    const todayCairo = getTodayCairoDateString(now, clinic.timezone);
    const tomorrowCairo = addDaysToCairoDateString(todayCairo, 1);
    const { startUtc, endUtcExclusive } = getCairoDayBounds(
      tomorrowCairo,
      clinic.timezone
    );
    const sendDate = toClinicLocalDate(now, clinic.timezone);

    const appointments = await tenantDb.appointment.findMany({
      where: {
        status: "BOOKED",
        startsAt: {
          gte: startUtc,
          lt: endUtcExclusive,
        },
      },
      include: {
        patient: {
          select: {
            id: true,
            preferredLocale: true,
            phoneE164: true,
            messagingOptedOut: true,
            archivedAt: true,
            anonymizedAt: true,
          },
        },
      },
    });

    let clinicEnqueued = 0;
    let clinicDuplicateSkipped = 0;
    let clinicEligibilitySkipped = 0;

    for (const appointment of appointments) {
      const eligibility = await evaluateReminderEligibility(tenantDb, {
        clinicId: clinic.id,
        patient: appointment.patient,
        appointment: { status: appointment.status },
        allowConfirmed: false,
      });

      const language = appointment.patient.preferredLocale ?? clinic.defaultLocale;

      try {
        const created = await tenantDb.reminder.create({
          data: {
            clinicId: clinic.id,
            appointmentId: appointment.id,
            patientId: appointment.patient.id,
            templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
            templateVersion: APPOINTMENT_REMINDER_TEMPLATE_VERSION,
            language,
            scheduledFor: now,
            sendDate,
            status: eligibility.eligible ? "SCHEDULED" : "SKIPPED",
            isManualResend: false,
            skipReason: eligibility.skipReason,
            attemptCount: 0,
          },
          select: { id: true },
        });

        if (eligibility.eligible) {
          clinicEnqueued += 1;
          eventsToDispatch.push({
            clinicId: clinic.id,
            reminderId: created.id,
            appointmentId: appointment.id,
          });
        } else {
          clinicEligibilitySkipped += 1;
        }
      } catch (error) {
        if (isPrismaUniqueError(error)) {
          clinicDuplicateSkipped += 1;
          continue;
        }
        throw error;
      }
    }

    totalEnqueued += clinicEnqueued;
    totalDuplicateSkipped += clinicDuplicateSkipped;
    totalEligibilitySkipped += clinicEligibilitySkipped;

    await tenantDb.auditLog.create({
      data: {
        clinicId: clinic.id,
        actorUserId: null,
        actorSource: "JOB",
        action: "reminder.batch_enqueued",
        entityType: "clinic",
        entityId: clinic.id,
        metadata: {
          cairoHour: currentCairoHour,
          targetDateCairo: tomorrowCairo,
          enqueued: clinicEnqueued,
          duplicateSkipped: clinicDuplicateSkipped,
          eligibilitySkipped: clinicEligibilitySkipped,
        },
      },
    });

    logger.info(
      {
        clinicId: clinic.id,
        cairoHour: currentCairoHour,
        enqueued: clinicEnqueued,
        duplicateSkipped: clinicDuplicateSkipped,
        eligibilitySkipped: clinicEligibilitySkipped,
      },
      "Scheduled WhatsApp reminder batch processed"
    );
  }

  return {
    currentCairoHour,
    clinicsProcessed: clinics.length,
    enqueued: totalEnqueued,
    duplicateSkipped: totalDuplicateSkipped,
    eligibilitySkipped: totalEligibilitySkipped,
    eventsToDispatch,
  };
}

/**
 * Dispatches a single scheduled `Reminder` row through the active
 * `WhatsAppProvider`.
 *
 * Re-checks eligibility immediately before sending, atomically increments
 * `attemptCount` to guard against concurrent workers, persists `providerMessageId`
 * and an outbound `MessageEvent(SENT)`, reconciles any early status receipts,
 * and marks terminal failures (with `REMINDER_FAILURE` notifications) when a
 * permanent error occurs or retries are exhausted.
 */
export async function dispatchScheduledReminder(params: {
  clinicId: string;
  reminderId: string;
  isFinalAttempt: boolean;
}): Promise<DispatchReminderResult> {
  const systemDb = getSystemDb();
  const clinic = await systemDb.clinic.findUnique({
    where: { id: params.clinicId },
    select: {
      id: true,
      name: true,
      defaultLocale: true,
      isDemo: true,
      whatsappPhoneNumberId: true,
    },
  });

  if (!clinic || clinic.isDemo || !clinic.whatsappPhoneNumberId) {
    return { status: "IGNORED" };
  }

  const tenantDb = getTenantDb({
    clinicId: clinic.id,
    userId: "system",
    role: "OPERATOR",
  });

  const reminder = await tenantDb.reminder.findUnique({
    where: { id: params.reminderId },
    include: {
      appointment: {
        select: {
          id: true,
          startsAt: true,
          status: true,
          doctor: {
            select: { displayName: true },
          },
        },
      },
      patient: {
        select: {
          id: true,
          fullName: true,
          phoneE164: true,
          preferredLocale: true,
          messagingOptedOut: true,
          archivedAt: true,
          anonymizedAt: true,
        },
      },
    },
  });

  if (!reminder) {
    return { status: "IGNORED" };
  }

  if (reminder.status !== "SCHEDULED") {
    return {
      status: "ALREADY_PROCESSED",
      currentStatus: reminder.status,
    };
  }

  const eligibility = await evaluateReminderEligibility(tenantDb, {
    clinicId: clinic.id,
    patient: reminder.patient,
    appointment: { status: reminder.appointment.status },
    allowConfirmed: false,
  });

  if (!eligibility.eligible) {
    const nextStatus: ReminderStatus =
      reminder.appointment.status === "CANCELLED" ? "CANCELLED" : "SKIPPED";

    await tenantDb.reminder.updateMany({
      where: {
        id: reminder.id,
        status: "SCHEDULED",
      },
      data: {
        status: nextStatus,
        skipReason: eligibility.skipReason,
      },
    });

    return {
      status: nextStatus === "CANCELLED" ? "CANCELLED" : "SKIPPED",
      skipReason: eligibility.skipReason,
    };
  }

  // Atomically claim this attempt so two concurrent workers never double-send.
  const claim = await tenantDb.reminder.updateMany({
    where: {
      id: reminder.id,
      status: "SCHEDULED",
      attemptCount: reminder.attemptCount,
    },
    data: {
      attemptCount: { increment: 1 },
    },
  });

  if (claim.count === 0) {
    return { status: "CONCURRENT_CLAIM_SKIPPED" };
  }

  const rendered = renderAppointmentReminderTemplate({
    language: reminder.language,
    patientName: reminder.patient.fullName,
    clinicName: clinic.name,
    doctorDisplayName: reminder.appointment.doctor?.displayName,
    startsAt: reminder.appointment.startsAt,
  });

  const provider = getWhatsAppProvider({ isDemo: clinic.isDemo });

  try {
    const result = await provider.sendTemplateMessage({
      reminderId: reminder.id,
      phoneNumberId: clinic.whatsappPhoneNumberId,
      toPhoneE164: reminder.patient.phoneE164!,
      templateName: rendered.templateName,
      language: rendered.language,
      bodyParameters: rendered.bodyParameters,
    });

    const sentAt = nowUtc();

    await tenantDb.reminder.updateMany({
      where: {
        id: reminder.id,
        status: "SCHEDULED",
      },
      data: {
        status: "SENT",
        providerMessageId: result.providerMessageId,
        sentAt,
      },
    });

    await tenantDb.messageEvent.createMany({
      data: [
        {
          clinicId: clinic.id,
          reminderId: reminder.id,
          appointmentId: reminder.appointment.id,
          patientId: reminder.patient.id,
          direction: "OUTBOUND",
          providerMessageId: result.providerMessageId,
          providerEventId: `outbound:${reminder.id}:sent`,
          eventType: "SENT",
          needsAttention: false,
          payloadRedacted: {
            messageType: "template",
            metaStatus: "sent",
          },
          occurredAt: sentAt,
        },
      ],
      skipDuplicates: true,
    });

    await reconcileEarlyStatusEvents(tenantDb, {
      clinicId: clinic.id,
      clinicDefaultLocale: clinic.defaultLocale,
      reminderId: reminder.id,
      appointmentId: reminder.appointment.id,
      patientId: reminder.patient.id,
      templateName: reminder.templateName,
      providerMessageId: result.providerMessageId,
    });

    return {
      status: "SENT",
      providerMessageId: result.providerMessageId,
    };
  } catch (error) {
    const failureCode =
      error instanceof WhatsAppProviderError ? error.failureCode : "UNKNOWN_ERROR";
    const isTransient = error instanceof TransientProviderError;

    if (!isTransient || params.isFinalAttempt) {
      await recordTerminalReminderFailure(tenantDb, {
        clinicId: clinic.id,
        clinicDefaultLocale: clinic.defaultLocale,
        reminderId: reminder.id,
        appointmentId: reminder.appointment.id,
        patientId: reminder.patient.id,
        templateName: reminder.templateName,
        failureCode,
      });
    }

    throw error;
  }
}

/**
 * Lists paginated reminders (newest first) and linked message events for a
 * clinic-scoped appointment.
 */
export async function listAppointmentReminders(
  ctx: AuthContext,
  appointmentId: string,
  options: { page?: number; pageSize?: number } = {}
) {
  const tenantDb = getTenantDb(ctx);

  const appointment = await tenantDb.appointment.findUnique({
    where: { id: appointmentId },
    select: { id: true },
  });

  if (!appointment) {
    throw new NotFoundError("Appointment not found.");
  }

  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, options.pageSize ?? 20));
  const skip = (page - 1) * pageSize;

  const [reminders, total, events] = await Promise.all([
    tenantDb.reminder.findMany({
      where: { appointmentId },
      orderBy: { createdAt: "desc" },
      skip,
      take: pageSize,
    }),
    tenantDb.reminder.count({
      where: { appointmentId },
    }),
    tenantDb.messageEvent.findMany({
      where: { appointmentId },
      orderBy: { occurredAt: "desc" },
      take: 100,
    }),
  ]);

  return {
    reminders,
    events,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

/**
 * Renders the exact localized reminder wording, quick-reply buttons, and
 * patient eligibility for an appointment without sending a message.
 */
export async function previewAppointmentReminder(
  ctx: AuthContext,
  appointmentId: string
): Promise<ReminderPreviewResult> {
  const tenantDb = getTenantDb(ctx);

  const appointment = await tenantDb.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      doctor: { select: { displayName: true } },
      patient: {
        select: {
          fullName: true,
          phoneE164: true,
          preferredLocale: true,
          messagingOptedOut: true,
          archivedAt: true,
          anonymizedAt: true,
        },
      },
    },
  });

  if (!appointment) {
    throw new NotFoundError("Appointment not found.");
  }

  const eligibility = await evaluateReminderEligibility(tenantDb, {
    clinicId: ctx.clinicId,
    patient: appointment.patient,
    appointment: { status: appointment.status },
    allowConfirmed: true,
  });

  const language =
    appointment.patient.preferredLocale ?? ctx.activeClinic.defaultLocale;
  const rendered = renderAppointmentReminderTemplate({
    language,
    patientName: appointment.patient.fullName,
    clinicName: ctx.activeClinic.name,
    doctorDisplayName: appointment.doctor?.displayName,
    startsAt: appointment.startsAt,
  });

  return {
    templateName: rendered.templateName,
    templateVersion: rendered.templateVersion,
    language: rendered.language,
    bodyText: rendered.bodyText,
    buttons: rendered.buttons,
    eligible: eligibility.eligible,
    skipReason: eligibility.skipReason,
  };
}

/**
 * Synchronously dispatches a manual reminder resend for an open future
 * appointment, enforcing eligibility, an atomic 1-hour cooldown per
 * appointment (`RateLimitError` 429 with `Retry-After`), and zero-PII audit logging.
 */
export async function manualResendAppointmentReminder(
  ctx: AuthContext,
  appointmentId: string,
  now: Date = nowUtc()
): Promise<{ reminder: Reminder; status: "SENT" | "FAILED" }> {
  const tenantDb = getTenantDb(ctx);

  const appointment = await tenantDb.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      doctor: { select: { displayName: true } },
      patient: {
        select: {
          id: true,
          fullName: true,
          phoneE164: true,
          preferredLocale: true,
          messagingOptedOut: true,
          archivedAt: true,
          anonymizedAt: true,
        },
      },
    },
  });

  if (!appointment) {
    throw new NotFoundError("Appointment not found.");
  }

  if (CLOSED_APPOINTMENT_STATUSES.has(appointment.status)) {
    throw new ConflictError(
      "Cannot resend a reminder for a cancelled, seen, or no-show appointment."
    );
  }

  if (appointment.startsAt.getTime() <= now.getTime()) {
    throw new ConflictError(
      "Cannot resend a reminder for an appointment that has already started."
    );
  }

  const eligibility = await evaluateReminderEligibility(tenantDb, {
    clinicId: ctx.clinicId,
    patient: appointment.patient,
    appointment: { status: appointment.status },
    allowConfirmed: true,
  });

  if (!eligibility.eligible) {
    throw new ConflictError(
      `Patient is not eligible to receive WhatsApp reminders (${eligibility.skipReason}).`
    );
  }

  const clinicRecord = await getSystemDb().clinic.findUnique({
    where: { id: ctx.clinicId },
    select: {
      whatsappPhoneNumberId: true,
      defaultLocale: true,
      timezone: true,
      isDemo: true,
    },
  });

  const isDemoClinic = clinicRecord?.isDemo ?? ctx.activeClinic.isDemo;
  const providerEnv = getWhatsAppProviderEnv();
  const phoneNumberId =
    clinicRecord?.whatsappPhoneNumberId ??
    (isDemoClinic || providerEnv.mode === "mock" ? "mock-phone-number-id" : null);

  if (!phoneNumberId) {
    throw new ConflictError(
      "WhatsApp sender phone number is not configured for this clinic."
    );
  }

  // Atomically claim the 1-hour manual resend cooldown on Appointment.lastManualResendAt.
  const cutoff = new Date(now.getTime() - MANUAL_RESEND_COOLDOWN_MS);
  const cooldownClaim = await tenantDb.appointment.updateMany({
    where: {
      id: appointment.id,
      OR: [{ lastManualResendAt: null }, { lastManualResendAt: { lte: cutoff } }],
    },
    data: {
      lastManualResendAt: now,
    },
  });

  if (cooldownClaim.count === 0) {
    const fresh = await tenantDb.appointment.findUnique({
      where: { id: appointment.id },
      select: { lastManualResendAt: true },
    });
    const remainingMs = fresh?.lastManualResendAt
      ? fresh.lastManualResendAt.getTime() + MANUAL_RESEND_COOLDOWN_MS - now.getTime()
      : MANUAL_RESEND_COOLDOWN_MS;
    const retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1000));

    throw new RateLimitError(
      "Manual reminder resend is limited to once per hour for this appointment.",
      retryAfterSeconds
    );
  }

  const language =
    appointment.patient.preferredLocale ?? ctx.activeClinic.defaultLocale;
  const rendered = renderAppointmentReminderTemplate({
    language,
    patientName: appointment.patient.fullName,
    clinicName: ctx.activeClinic.name,
    doctorDisplayName: appointment.doctor?.displayName,
    startsAt: appointment.startsAt,
  });

  const sendDate = toClinicLocalDate(now, ctx.activeClinic.timezone);
  const createdReminder = await tenantDb.reminder.create({
    data: {
      clinicId: ctx.clinicId,
      appointmentId: appointment.id,
      patientId: appointment.patient.id,
      templateName: rendered.templateName,
      templateVersion: rendered.templateVersion,
      language: rendered.language,
      scheduledFor: now,
      sendDate,
      status: "SCHEDULED",
      isManualResend: true,
      attemptCount: 1,
    },
  });

  const provider = getWhatsAppProvider({ isDemo: isDemoClinic });

  try {
    const result = await provider.sendTemplateMessage({
      reminderId: createdReminder.id,
      phoneNumberId,
      toPhoneE164: appointment.patient.phoneE164!,
      templateName: rendered.templateName,
      language: rendered.language,
      bodyParameters: rendered.bodyParameters,
    });

    const sentAt = nowUtc();
    const updatedReminder = await tenantDb.reminder.update({
      where: { id: createdReminder.id },
      data: {
        status: "SENT",
        providerMessageId: result.providerMessageId,
        sentAt,
      },
    });

    await tenantDb.messageEvent.createMany({
      data: [
        {
          clinicId: ctx.clinicId,
          reminderId: createdReminder.id,
          appointmentId: appointment.id,
          patientId: appointment.patient.id,
          direction: "OUTBOUND",
          providerMessageId: result.providerMessageId,
          providerEventId: `outbound:${createdReminder.id}:sent`,
          eventType: "SENT",
          needsAttention: false,
          payloadRedacted: {
            messageType: "template",
            metaStatus: "sent",
          },
          occurredAt: sentAt,
        },
      ],
      skipDuplicates: true,
    });

    await reconcileEarlyStatusEvents(tenantDb, {
      clinicId: ctx.clinicId,
      clinicDefaultLocale: ctx.activeClinic.defaultLocale,
      reminderId: createdReminder.id,
      appointmentId: appointment.id,
      patientId: appointment.patient.id,
      templateName: createdReminder.templateName,
      providerMessageId: result.providerMessageId,
    });

    await tenantDb.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "reminder.manual_resend",
        entityType: "reminder",
        entityId: createdReminder.id,
        metadata: {
          appointmentId: appointment.id,
          templateName: createdReminder.templateName,
          status: "SENT",
        },
      },
    });

    return {
      reminder: updatedReminder,
      status: "SENT",
    };
  } catch (error) {
    const failureCode =
      error instanceof WhatsAppProviderError ? error.failureCode : "UNKNOWN_ERROR";

    await recordTerminalReminderFailure(tenantDb, {
      clinicId: ctx.clinicId,
      clinicDefaultLocale: ctx.activeClinic.defaultLocale,
      reminderId: createdReminder.id,
      appointmentId: appointment.id,
      patientId: appointment.patient.id,
      templateName: createdReminder.templateName,
      failureCode,
    });

    await tenantDb.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "reminder.manual_resend",
        entityType: "reminder",
        entityId: createdReminder.id,
        metadata: {
          appointmentId: appointment.id,
          templateName: createdReminder.templateName,
          status: "FAILED",
          failureCode,
        },
      },
    });

    const failedReminder = await tenantDb.reminder.findUniqueOrThrow({
      where: { id: createdReminder.id },
    });

    return {
      reminder: failedReminder,
      status: "FAILED",
    };
  }
}
