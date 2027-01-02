import crypto, { randomUUID } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as appointmentRemindersGet } from "@/app/api/appointments/[appointmentId]/reminders/route";
import { GET as appointmentReminderPreviewGet } from "@/app/api/appointments/[appointmentId]/reminders/preview/route";
import { POST as appointmentReminderResendPost } from "@/app/api/appointments/[appointmentId]/reminders/resend/route";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import {
  GET as whatsappWebhookGet,
  POST as whatsappWebhookPost,
} from "@/app/api/webhooks/whatsapp/route";
import { resetAuthCache } from "@/server/auth/auth";
import {
  getDefaultMockWhatsAppProvider,
  PermanentProviderError,
  TransientProviderError,
} from "@/server/integrations/whatsapp";
import { resetServerEnvCache } from "@/server/lib/env";
import { hashPhoneForTombstone } from "@/server/lib/phone";
import {
  addDaysToCairoDateString,
  CLINIC_TIMEZONE,
  getTodayCairoDateString,
  parseCairoDateTime,
} from "@/server/lib/time";
import {
  WHATSAPP_BUTTON_CANCEL_ID,
  WHATSAPP_BUTTON_CONFIRM_ID,
} from "@/server/lib/whatsapp-templates";
import {
  dispatchScheduledReminder,
  prepareScheduledRemindersForHour,
} from "@/server/services/reminder.service";
import { provisionClinic } from "../../../../scripts/provision-clinic";

const BASE_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const TEST_APP_SECRET = "meta-test-app-secret-for-integration-tests";
const TEST_VERIFY_TOKEN = "meta-test-verify-token-for-integration-tests";

function extractCookieHeader(response: Response): string {
  const getSetCookie = (response.headers as Headers & { getSetCookie?: () => string[] })
    .getSetCookie;

  const rawCookies = getSetCookie
    ? getSetCookie.call(response.headers)
    : [response.headers.get("set-cookie")].filter((v): v is string => Boolean(v));

  return rawCookies
    .map((entry) => entry.split(";")[0]?.trim())
    .filter((pair): pair is string => Boolean(pair))
    .join("; ");
}

async function signIn(email: string, password: string): Promise<string> {
  const response = await authPost(
    new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE_URL,
        "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ email, password }),
    })
  );
  expect(response.status).toBe(200);
  return extractCookieHeader(response);
}

function createSignedWebhookRequest(
  payload: unknown,
  options?: { secret?: string; signatureOverride?: string | null }
): Request {
  const rawBody = JSON.stringify(payload);
  const secret = options?.secret ?? TEST_APP_SECRET;
  const sig =
    options?.signatureOverride !== undefined
      ? options.signatureOverride
      : `sha256=${crypto
          .createHmac("sha256", secret)
          .update(rawBody, "utf8")
          .digest("hex")}`;

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (sig !== null) {
    headers["x-hub-signature-256"] = sig;
  }

  return new Request(`${BASE_URL}/api/webhooks/whatsapp`, {
    method: "POST",
    headers,
    body: rawBody,
  });
}

describe("WhatsApp reminders and webhook loop integration (Feature 7)", () => {
  const prisma = new PrismaClient();
  const mockProvider = getDefaultMockWhatsAppProvider();
  const suffix = randomUUID().slice(0, 8);
  const clinicAEmail = `wa.owner.a.${suffix}@clinicflow.test`;
  const clinicBEmail = `wa.owner.b.${suffix}@clinicflow.test`;
  const ownerPassword = "OwnerStrongPassword!2026";
  const clinicAPhoneNumberId = `wa-phone-a-${suffix}`;
  const demoPhoneNumberId = `wa-phone-demo-${suffix}`;

  let clinicAId = "";
  let clinicBId = "";
  let demoClinicId = "";
  let clinicAOwnerUserId = "";
  let clinicBOwnerUserId = "";
  let ownerACookie = "";
  let ownerBCookie = "";

  // Use a deterministic Cairo hour (18:00 Cairo) for scheduled batch tests.
  const testRunNow = new Date(
    new TZDate(2027, 5, 10, 18, 15, 0, 0, CLINIC_TIMEZONE).getTime()
  );
  const tomorrowCairo = addDaysToCairoDateString(
    getTodayCairoDateString(testRunNow, CLINIC_TIMEZONE),
    1
  );

  beforeAll(async () => {
    if (!process.env.BETTER_AUTH_SECRET) {
      process.env.BETTER_AUTH_SECRET = "test-secret-key-for-clinicflow-auth-32chars!";
    }
    if (!process.env.BETTER_AUTH_URL) {
      process.env.BETTER_AUTH_URL = BASE_URL;
    }
    if (!process.env.TOMBSTONE_HMAC_SECRET) {
      process.env.TOMBSTONE_HMAC_SECRET = "a".repeat(64);
    }
    process.env.WHATSAPP_PROVIDER_MODE = "mock";
    process.env.WHATSAPP_APP_SECRET = TEST_APP_SECRET;
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = TEST_VERIFY_TOKEN;
    resetServerEnvCache();
    resetAuthCache();

    const clinicA = await provisionClinic(prisma, {
      clinicName: `WA Clinic A ${suffix}`,
      clinicSlug: `wa-clinic-a-${suffix}`,
      ownerEmail: clinicAEmail,
      ownerName: "Dr. WA Owner A",
      ownerPassword,
      defaultLocale: "AR",
    });
    clinicAId = clinicA.clinicId;
    clinicAOwnerUserId = clinicA.ownerUserId;

    await prisma.clinic.update({
      where: { id: clinicAId },
      data: {
        whatsappPhoneNumberId: clinicAPhoneNumberId,
        reminderSendHour: 18,
      },
    });

    const clinicB = await provisionClinic(prisma, {
      clinicName: `WA Clinic B ${suffix}`,
      clinicSlug: `wa-clinic-b-${suffix}`,
      ownerEmail: clinicBEmail,
      ownerName: "Dr. WA Owner B",
      ownerPassword,
      defaultLocale: "EN",
    });
    clinicBId = clinicB.clinicId;
    clinicBOwnerUserId = clinicB.ownerUserId;

    // Create a demo clinic with a WhatsApp phone number ID to verify it is always ignored.
    const demoClinic = await prisma.clinic.create({
      data: {
        name: `WA Demo Clinic ${suffix}`,
        slug: `wa-demo-clinic-${suffix}`,
        isDemo: true,
        whatsappPhoneNumberId: demoPhoneNumberId,
        reminderSendHour: 18,
      },
    });
    demoClinicId = demoClinic.id;

    ownerACookie = await signIn(clinicAEmail, ownerPassword);
    ownerBCookie = await signIn(clinicBEmail, ownerPassword);
  });

  beforeEach(() => {
    mockProvider.reset();
    process.env.WHATSAPP_PROVIDER_MODE = "mock";
    process.env.WHATSAPP_APP_SECRET = TEST_APP_SECRET;
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = TEST_VERIFY_TOKEN;
    resetServerEnvCache();
  });

  afterAll(async () => {
    const clinicIds = [clinicAId, clinicBId, demoClinicId].filter(Boolean);
    const userIds = [clinicAOwnerUserId, clinicBOwnerUserId].filter(Boolean);

    if (clinicIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await prisma.notification.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await prisma.messageEvent.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await prisma.reminder.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await prisma.appointment.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await prisma.patientConsent.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.phoneTombstone.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.patient.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await prisma.doctor.deleteMany({ where: { clinicId: { in: clinicIds } } });
      await prisma.clinicMembership.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.session.deleteMany({ where: { activeClinicId: { in: clinicIds } } });
      await prisma.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    }
    if (userIds.length > 0) {
      await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.account.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }

    await prisma.$disconnect();
  });

  it("AC-1, AC-2, AC-3: schedules tomorrow's BOOKED appointments once, skips ineligible patients and demo clinics, and reconciles early status events", async () => {
    const startsAt = parseCairoDateTime(tomorrowCairo, "14:00", CLINIC_TIMEZONE);

    // Eligible patient in Clinic A
    const eligiblePatient = await prisma.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Nadia Eligible",
        phoneE164: `+2010${Math.floor(10000000 + Math.random() * 89999999)}`,
        preferredLocale: "AR",
      },
    });
    const eligibleAppt = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: eligiblePatient.id,
        startsAt,
        status: "BOOKED",
      },
    });

    // Opted-out patient
    const optedOutPatient = await prisma.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Opted Out Patient",
        phoneE164: `+2011${Math.floor(10000000 + Math.random() * 89999999)}`,
        messagingOptedOut: true,
        messagingOptedOutAt: new Date(),
      },
    });
    const optedOutAppt = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: optedOutPatient.id,
        startsAt,
        status: "BOOKED",
      },
    });

    // Tombstoned patient
    const tombstonedPhone = `+2012${Math.floor(10000000 + Math.random() * 89999999)}`;
    const tombstonedPatient = await prisma.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Tombstoned Patient",
        phoneE164: tombstonedPhone,
      },
    });
    await prisma.phoneTombstone.create({
      data: {
        clinicId: clinicAId,
        phoneHash: hashPhoneForTombstone(clinicAId, tombstonedPhone),
        reason: "PERMANENT_OPT_OUT",
      },
    });
    const tombstonedAppt = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: tombstonedPatient.id,
        startsAt,
        status: "BOOKED",
      },
    });

    // Demo clinic appointment (must never be picked up)
    const demoPatient = await prisma.patient.create({
      data: {
        clinicId: demoClinicId,
        fullName: "Demo Patient",
        phoneE164: `+2015${Math.floor(10000000 + Math.random() * 89999999)}`,
      },
    });
    await prisma.appointment.create({
      data: {
        clinicId: demoClinicId,
        patientId: demoPatient.id,
        startsAt,
        status: "BOOKED",
      },
    });

    // Run cron planner first time
    const firstBatch = await prepareScheduledRemindersForHour(testRunNow);
    const clinicAEvents = firstBatch.eventsToDispatch.filter(
      (e) => e.clinicId === clinicAId
    );
    expect(clinicAEvents).toHaveLength(1);
    expect(clinicAEvents[0]?.appointmentId).toBe(eligibleAppt.id);

    // Demo clinic must have zero reminders created
    const demoReminders = await prisma.reminder.count({
      where: { clinicId: demoClinicId },
    });
    expect(demoReminders).toBe(0);

    // Ineligible patients recorded as SKIPPED with canonical skipReason
    const skippedOptOut = await prisma.reminder.findFirst({
      where: { appointmentId: optedOutAppt.id },
    });
    expect(skippedOptOut?.status).toBe("SKIPPED");
    expect(skippedOptOut?.skipReason).toBe("OPTED_OUT");

    const skippedTombstone = await prisma.reminder.findFirst({
      where: { appointmentId: tombstonedAppt.id },
    });
    expect(skippedTombstone?.status).toBe("SKIPPED");
    expect(skippedTombstone?.skipReason).toBe("PHONE_TOMBSTONED");

    // Pre-insert an early inbound DELIVERED event for the upcoming providerMessageId
    const fixedWamid = `wamid.early.${randomUUID()}`;
    await prisma.messageEvent.create({
      data: {
        clinicId: clinicAId,
        direction: "INBOUND",
        providerMessageId: fixedWamid,
        providerEventId: `inbound:status:${fixedWamid}:delivered`,
        eventType: "DELIVERED",
        occurredAt: new Date(),
      },
    });

    mockProvider.enqueueOutcome({ type: "success", providerMessageId: fixedWamid });
    const dispatchResult = await dispatchScheduledReminder({
      clinicId: clinicAId,
      reminderId: clinicAEvents[0]!.reminderId,
      isFinalAttempt: false,
    });
    expect(dispatchResult.status).toBe("SENT");
    expect(dispatchResult.providerMessageId).toBe(fixedWamid);

    // Verify early status reconciliation promoted Reminder to DELIVERED
    const reconciled = await prisma.reminder.findUnique({
      where: { id: clinicAEvents[0]!.reminderId },
    });
    expect(reconciled?.status).toBe("DELIVERED");
    expect(reconciled?.providerMessageId).toBe(fixedWamid);

    // Re-running cron must enqueue zero duplicates
    const secondBatch = await prepareScheduledRemindersForHour(testRunNow);
    const secondClinicAEvents = secondBatch.eventsToDispatch.filter(
      (e) => e.clinicId === clinicAId
    );
    expect(secondClinicAEvents).toHaveLength(0);
    expect(secondBatch.duplicateSkipped).toBeGreaterThanOrEqual(3);
  });

  it("AC-4: retries transient failures on the same Reminder row and creates deduplicated notifications on permanent failure", async () => {
    const startsAt = parseCairoDateTime(tomorrowCairo, "16:00", CLINIC_TIMEZONE);
    const patient = await prisma.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Retry Test Patient",
        phoneE164: `+2010${Math.floor(10000000 + Math.random() * 89999999)}`,
      },
    });
    const apptRetry = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patient.id,
        startsAt,
        status: "BOOKED",
      },
    });
    const reminderRetry = await prisma.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: apptRetry.id,
        patientId: patient.id,
        templateName: "appointment_reminder_v1",
        templateVersion: "1",
        language: "AR",
        scheduledFor: new Date(),
        sendDate: new Date("2027-06-10T00:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    // Two transient 503 failures then success on attempt 3
    mockProvider.enqueueOutcome({
      type: "error",
      error: new TransientProviderError("HTTP_503", "Meta unavailable"),
    });
    mockProvider.enqueueOutcome({
      type: "error",
      error: new TransientProviderError("HTTP_503", "Meta unavailable"),
    });
    mockProvider.enqueueOutcome({
      type: "success",
      providerMessageId: `wamid.retry.${randomUUID()}`,
    });

    await expect(
      dispatchScheduledReminder({
        clinicId: clinicAId,
        reminderId: reminderRetry.id,
        isFinalAttempt: false,
      })
    ).rejects.toThrow(TransientProviderError);

    await expect(
      dispatchScheduledReminder({
        clinicId: clinicAId,
        reminderId: reminderRetry.id,
        isFinalAttempt: false,
      })
    ).rejects.toThrow(TransientProviderError);

    const thirdAttempt = await dispatchScheduledReminder({
      clinicId: clinicAId,
      reminderId: reminderRetry.id,
      isFinalAttempt: true,
    });
    expect(thirdAttempt.status).toBe("SENT");

    const updatedRetry = await prisma.reminder.findUnique({
      where: { id: reminderRetry.id },
    });
    expect(updatedRetry?.attemptCount).toBe(3);
    expect(updatedRetry?.status).toBe("SENT");

    // Permanent 400 error -> FAILED + 1 MessageEvent(FAILED) + deduplicated REMINDER_FAILURE notification
    const apptPerm = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patient.id,
        startsAt: parseCairoDateTime(tomorrowCairo, "17:00", CLINIC_TIMEZONE),
        status: "BOOKED",
      },
    });
    const reminderPerm = await prisma.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: apptPerm.id,
        patientId: patient.id,
        templateName: "appointment_reminder_v1",
        templateVersion: "1",
        language: "AR",
        scheduledFor: new Date(),
        sendDate: new Date("2027-06-10T00:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    mockProvider.enqueueOutcome({
      type: "error",
      error: new PermanentProviderError("META_131026", "Undeliverable"),
    });

    await expect(
      dispatchScheduledReminder({
        clinicId: clinicAId,
        reminderId: reminderPerm.id,
        isFinalAttempt: false,
      })
    ).rejects.toThrow(PermanentProviderError);

    const failedReminder = await prisma.reminder.findUnique({
      where: { id: reminderPerm.id },
    });
    expect(failedReminder?.status).toBe("FAILED");
    expect(failedReminder?.failureCode).toBe("META_131026");

    const failedNotifications = await prisma.notification.findMany({
      where: {
        clinicId: clinicAId,
        relatedEntityId: reminderPerm.id,
        type: "REMINDER_FAILURE",
      },
    });
    expect(failedNotifications).toHaveLength(1);
    expect(failedNotifications[0]?.recipientUserId).toBe(clinicAOwnerUserId);
  });

  it("AC-5, AC-6, AC-7: verifies webhook security, deduplicates replays, handles confirm/cancel/STOP/free text, and enforces monotonic statuses", async () => {
    // 1. GET verification handshake
    const validGet = await whatsappWebhookGet(
      new Request(
        `${BASE_URL}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${TEST_VERIFY_TOKEN}&hub.challenge=challenge-123`
      )
    );
    expect(validGet.status).toBe(200);
    expect(await validGet.text()).toBe("challenge-123");

    const badGet = await whatsappWebhookGet(
      new Request(
        `${BASE_URL}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=challenge-123`
      )
    );
    expect(badGet.status).toBe(403);

    // 2. Unsigned or tampered POST returns 401 with zero DB writes
    const unsignedRes = await whatsappWebhookPost(
      createSignedWebhookRequest(
        { object: "whatsapp_business_account" },
        { signatureOverride: null }
      )
    );
    expect(unsignedRes.status).toBe(401);

    const tamperedRes = await whatsappWebhookPost(
      createSignedWebhookRequest(
        { object: "whatsapp_business_account" },
        { signatureOverride: `sha256=${"0".repeat(64)}` }
      )
    );
    expect(tamperedRes.status).toBe(401);

    // 3. Payload > 1 MB returns 413
    const hugeBody = "x".repeat(1_048_577);
    const hugeRes = await whatsappWebhookPost(
      new Request(`${BASE_URL}/api/webhooks/whatsapp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: hugeBody,
      })
    );
    expect(hugeRes.status).toBe(413);

    // Seed patient, appointment, and sent reminder for webhook replies
    const phoneDigits = `2010${Math.floor(10000000 + Math.random() * 89999999)}`;
    const patient = await prisma.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Webhook Patient",
        phoneE164: `+${phoneDigits}`,
      },
    });
    const appt = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patient.id,
        startsAt: parseCairoDateTime(tomorrowCairo, "11:00", CLINIC_TIMEZONE),
        status: "BOOKED",
      },
    });
    const sentWamid = `wamid.sent.${randomUUID()}`;
    const reminder = await prisma.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: appt.id,
        patientId: patient.id,
        templateName: "appointment_reminder_v1",
        templateVersion: "1",
        language: "AR",
        scheduledFor: new Date(),
        sendDate: new Date("2027-06-10T00:00:00.000Z"),
        status: "SENT",
        providerMessageId: sentWamid,
        sentAt: new Date(),
      },
    });

    // 4. Confirm button replayed twice -> 1 MessageEvent, BOOKED -> CONFIRMED
    const confirmMsgId = `wamid.in.confirm.${randomUUID()}`;
    const confirmPayload = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: clinicAPhoneNumberId },
                messages: [
                  {
                    id: confirmMsgId,
                    from: phoneDigits,
                    type: "button",
                    context: { id: sentWamid },
                    button: {
                      payload: WHATSAPP_BUTTON_CONFIRM_ID,
                      text: "تأكيد الموعد",
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const confirmRes1 = await whatsappWebhookPost(
      createSignedWebhookRequest(confirmPayload)
    );
    const confirmRes2 = await whatsappWebhookPost(
      createSignedWebhookRequest(confirmPayload)
    );
    expect(confirmRes1.status).toBe(200);
    expect(confirmRes2.status).toBe(200);

    const confirmedAppt = await prisma.appointment.findUnique({
      where: { id: appt.id },
    });
    expect(confirmedAppt?.status).toBe("CONFIRMED");
    expect(confirmedAppt?.statusChangeSource).toBe("WEBHOOK");
    expect(confirmedAppt?.statusChangedByUserId).toBeNull();

    const confirmEvents = await prisma.messageEvent.findMany({
      where: { providerEventId: `inbound:msg:${confirmMsgId}` },
    });
    expect(confirmEvents).toHaveLength(1);

    // 5. Out-of-order status webhooks: read then delivered -> stays READ
    const statusPayload = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: clinicAPhoneNumberId },
                statuses: [
                  { id: sentWamid, status: "read", timestamp: "1800000010" },
                  { id: sentWamid, status: "delivered", timestamp: "1800000005" },
                ],
              },
            },
          ],
        },
      ],
    };
    const statusRes = await whatsappWebhookPost(
      createSignedWebhookRequest(statusPayload)
    );
    expect(statusRes.status).toBe(200);

    const readReminder = await prisma.reminder.findUnique({
      where: { id: reminder.id },
    });
    expect(readReminder?.status).toBe("READ");

    // 6. Normal Arabic sentence with cancel word -> TEXT_REPLY with needsAttention=true (NOT STOP)
    const sentenceMsgId = `wamid.in.text.${randomUUID()}`;
    const sentencePayload = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: clinicAPhoneNumberId },
                messages: [
                  {
                    id: sentenceMsgId,
                    from: phoneDigits,
                    type: "text",
                    text: { body: "أريد إلغاء موعدي وتأجيله للسبت" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(
      (await whatsappWebhookPost(createSignedWebhookRequest(sentencePayload))).status
    ).toBe(200);
    const textEvent = await prisma.messageEvent.findUnique({
      where: { providerEventId: `inbound:msg:${sentenceMsgId}` },
    });
    expect(textEvent?.eventType).toBe("TEXT_REPLY");
    expect(textEvent?.needsAttention).toBe(true);
    expect(textEvent?.replyText).toBe("أريد إلغاء موعدي وتأجيله للسبت");
    expect(textEvent?.patientId).toBe(patient.id);

    // 7. Standalone Arabic STOP keyword ("الغاء" without hamza) -> opts out patient, cancels SCHEDULED reminders, no PhoneTombstone
    const scheduledFutureReminder = await prisma.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: appt.id,
        patientId: patient.id,
        templateName: "appointment_reminder_v1",
        templateVersion: "1",
        language: "AR",
        scheduledFor: new Date(),
        sendDate: new Date("2027-06-11T00:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    const stopMsgId = `wamid.in.stop.${randomUUID()}`;
    const stopPayload = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: clinicAPhoneNumberId },
                messages: [
                  {
                    id: stopMsgId,
                    from: phoneDigits,
                    type: "text",
                    text: { body: "الغاء!" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(
      (await whatsappWebhookPost(createSignedWebhookRequest(stopPayload))).status
    ).toBe(200);

    const optedOutPatient = await prisma.patient.findUnique({
      where: { id: patient.id },
    });
    expect(optedOutPatient?.messagingOptedOut).toBe(true);

    const consent = await prisma.patientConsent.findFirst({
      where: { patientId: patient.id, source: "WHATSAPP_STOP" },
    });
    expect(consent?.granted).toBe(false);
    expect(consent?.recordedByUserId).toBeNull();

    const cancelledReminder = await prisma.reminder.findUnique({
      where: { id: scheduledFutureReminder.id },
    });
    expect(cancelledReminder?.status).toBe("CANCELLED");

    const tombstoneCount = await prisma.phoneTombstone.count({
      where: {
        clinicId: clinicAId,
        phoneHash: hashPhoneForTombstone(clinicAId, `+${phoneDigits}`),
      },
    });
    expect(tombstoneCount).toBe(0);

    // 8. Cancel button on CONFIRMED -> CANCELLED, then Confirm on CANCELLED -> unchanged + needsAttention=true
    const cancelMsgId = `wamid.in.cancel.${randomUUID()}`;
    const cancelPayload = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: clinicAPhoneNumberId },
                messages: [
                  {
                    id: cancelMsgId,
                    from: phoneDigits,
                    type: "interactive",
                    context: { id: sentWamid },
                    interactive: {
                      type: "button_reply",
                      button_reply: {
                        id: WHATSAPP_BUTTON_CANCEL_ID,
                        title: "إلغاء الموعد",
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(
      (await whatsappWebhookPost(createSignedWebhookRequest(cancelPayload))).status
    ).toBe(200);
    expect(
      (await prisma.appointment.findUnique({ where: { id: appt.id } }))?.status
    ).toBe("CANCELLED");

    const lateConfirmMsgId = `wamid.in.lateconfirm.${randomUUID()}`;
    const lateConfirmPayload = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: clinicAPhoneNumberId },
                messages: [
                  {
                    id: lateConfirmMsgId,
                    from: phoneDigits,
                    type: "button",
                    context: { id: sentWamid },
                    button: {
                      payload: WHATSAPP_BUTTON_CONFIRM_ID,
                      text: "تأكيد الموعد",
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(
      (await whatsappWebhookPost(createSignedWebhookRequest(lateConfirmPayload))).status
    ).toBe(200);
    expect(
      (await prisma.appointment.findUnique({ where: { id: appt.id } }))?.status
    ).toBe("CANCELLED");
    const lateConfirmEvent = await prisma.messageEvent.findUnique({
      where: { providerEventId: `inbound:msg:${lateConfirmMsgId}` },
    });
    expect(lateConfirmEvent?.needsAttention).toBe(true);
  });

  it("AC-8: enforces staff auth, tenant isolation, template preview, and atomic 1-hour manual resend cooldown", async () => {
    const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const patient = await prisma.patient.create({
      data: {
        clinicId: clinicAId,
        fullName: "Staff API Patient",
        phoneE164: `+2010${Math.floor(10000000 + Math.random() * 89999999)}`,
        preferredLocale: "EN",
      },
    });
    const appt = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patient.id,
        startsAt: futureDate,
        status: "BOOKED",
      },
    });

    // Unauthenticated request -> 401
    const unauthRes = await appointmentReminderPreviewGet(
      new Request(`${BASE_URL}/api/appointments/${appt.id}/reminders/preview`),
      { params: Promise.resolve({ appointmentId: appt.id }) }
    );
    expect(unauthRes.status).toBe(401);

    // Cross-clinic request (Clinic B owner accessing Clinic A appointment) -> 404
    const crossClinicRes = await appointmentReminderPreviewGet(
      new Request(`${BASE_URL}/api/appointments/${appt.id}/reminders/preview`, {
        headers: { cookie: ownerBCookie },
      }),
      { params: Promise.resolve({ appointmentId: appt.id }) }
    );
    expect(crossClinicRes.status).toBe(404);

    // Preview returns filled English template + buttons + eligible=true
    const previewRes = await appointmentReminderPreviewGet(
      new Request(`${BASE_URL}/api/appointments/${appt.id}/reminders/preview`, {
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({ appointmentId: appt.id }) }
    );
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as {
      templateName: string;
      language: string;
      bodyText: string;
      buttons: Array<{ id: string; label: string }>;
      eligible: boolean;
    };
    expect(previewBody.templateName).toBe("appointment_reminder_v1");
    expect(previewBody.language).toBe("EN");
    expect(previewBody.bodyText).toContain("Staff API Patient");
    expect(previewBody.buttons).toHaveLength(2);
    expect(previewBody.eligible).toBe(true);

    // First manual resend succeeds (201)
    const resend1 = await appointmentReminderResendPost(
      new Request(`${BASE_URL}/api/appointments/${appt.id}/reminders/resend`, {
        method: "POST",
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({ appointmentId: appt.id }) }
    );
    expect(resend1.status).toBe(201);

    // Second manual resend within 1 hour returns 429 with Retry-After header
    const resend2 = await appointmentReminderResendPost(
      new Request(`${BASE_URL}/api/appointments/${appt.id}/reminders/resend`, {
        method: "POST",
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({ appointmentId: appt.id }) }
    );
    expect(resend2.status).toBe(429);
    const retryAfter = Number(resend2.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(3600);

    // Paginated reminders list returns the created manual reminder + outbound event
    const listRes = await appointmentRemindersGet(
      new Request(
        `${BASE_URL}/api/appointments/${appt.id}/reminders?page=1&pageSize=10`,
        {
          headers: { cookie: ownerACookie },
        }
      ),
      { params: Promise.resolve({ appointmentId: appt.id }) }
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      reminders: Array<{ isManualResend: boolean; status: string }>;
      events: Array<{ eventType: string }>;
      pagination: { total: number };
    };
    expect(listBody.pagination.total).toBe(1);
    expect(listBody.reminders[0]?.isManualResend).toBe(true);
    expect(listBody.reminders[0]?.status).toBe("SENT");
    expect(listBody.events.some((e) => e.eventType === "SENT")).toBe(true);

    // Closed appointment resend -> 409
    await prisma.appointment.update({
      where: { id: appt.id },
      data: { status: "CANCELLED", lastManualResendAt: null },
    });
    const closedResend = await appointmentReminderResendPost(
      new Request(`${BASE_URL}/api/appointments/${appt.id}/reminders/resend`, {
        method: "POST",
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({ appointmentId: appt.id }) }
    );
    expect(closedResend.status).toBe(409);

    // Past appointment resend -> 409
    const pastAppt = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patient.id,
        startsAt: new Date(Date.now() - 60 * 60 * 1000),
        status: "BOOKED",
      },
    });
    const pastResend = await appointmentReminderResendPost(
      new Request(`${BASE_URL}/api/appointments/${pastAppt.id}/reminders/resend`, {
        method: "POST",
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({ appointmentId: pastAppt.id }) }
    );
    expect(pastResend.status).toBe(409);

    // Simultaneous manual resend calls -> exactly one 201 and one 429
    const raceAppt = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patient.id,
        startsAt: new Date(Date.now() + 36 * 60 * 60 * 1000),
        status: "BOOKED",
      },
    });
    const [raceA, raceB] = await Promise.all([
      appointmentReminderResendPost(
        new Request(`${BASE_URL}/api/appointments/${raceAppt.id}/reminders/resend`, {
          method: "POST",
          headers: { cookie: ownerACookie },
        }),
        { params: Promise.resolve({ appointmentId: raceAppt.id }) }
      ),
      appointmentReminderResendPost(
        new Request(`${BASE_URL}/api/appointments/${raceAppt.id}/reminders/resend`, {
          method: "POST",
          headers: { cookie: ownerACookie },
        }),
        { params: Promise.resolve({ appointmentId: raceAppt.id }) }
      ),
    ]);
    expect([raceA.status, raceB.status].sort()).toEqual([201, 429]);
  });

  it("AC-5, AC-6 edge cases: fails closed on missing webhook env, rejects bad JSON, ignores demo/non-messages, and stores unknown context.id or unrecognized buttons safely", async () => {
    // Missing GET query params -> 400
    const missingParamsGet = await whatsappWebhookGet(
      new Request(`${BASE_URL}/api/webhooks/whatsapp?hub.mode=subscribe`)
    );
    expect(missingParamsGet.status).toBe(400);

    // Missing webhook env -> fail closed 500
    const prevSecret = process.env.WHATSAPP_APP_SECRET;
    delete process.env.WHATSAPP_APP_SECRET;
    resetServerEnvCache();
    const missingEnvGet = await whatsappWebhookGet(
      new Request(
        `${BASE_URL}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${TEST_VERIFY_TOKEN}&hub.challenge=abc`
      )
    );
    expect(missingEnvGet.status).toBe(500);
    process.env.WHATSAPP_APP_SECRET = prevSecret;
    resetServerEnvCache();

    // Valid signature on malformed JSON -> 400
    const badJsonBody = "{not-valid-json";
    const badJsonSig = `sha256=${crypto
      .createHmac("sha256", TEST_APP_SECRET)
      .update(badJsonBody, "utf8")
      .digest("hex")}`;
    const badJsonRes = await whatsappWebhookPost(
      new Request(`${BASE_URL}/api/webhooks/whatsapp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256": badJsonSig,
        },
        body: badJsonBody,
      })
    );
    expect(badJsonRes.status).toBe(400);

    // Demo clinic & non-messages field ignored with 200 and zero DB writes
    const demoMsgId = `wamid.demo.ignored.${randomUUID()}`;
    const demoRes = await whatsappWebhookPost(
      createSignedWebhookRequest({
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              { field: "account_alerts", value: {} },
              {
                field: "messages",
                value: {
                  metadata: { phone_number_id: demoPhoneNumberId },
                  messages: [{ id: demoMsgId, type: "text", text: { body: "Hello" } }],
                },
              },
            ],
          },
        ],
      })
    );
    expect(demoRes.status).toBe(200);
    expect(
      await prisma.messageEvent.findUnique({
        where: { providerEventId: `inbound:msg:${demoMsgId}` },
      })
    ).toBeNull();

    // Unknown context.id confirm -> unmatched with needsAttention=false; unrecognized button -> TEXT_REPLY with needsAttention=true
    const unknownCtxMsgId = `wamid.unknown.ctx.${randomUUID()}`;
    const weirdBtnMsgId = `wamid.weird.btn.${randomUUID()}`;
    const edgeRes = await whatsappWebhookPost(
      createSignedWebhookRequest({
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: {
                  metadata: { phone_number_id: clinicAPhoneNumberId },
                  messages: [
                    {
                      id: unknownCtxMsgId,
                      type: "button",
                      context: { id: "wamid.does.not.exist" },
                      button: { payload: WHATSAPP_BUTTON_CONFIRM_ID, text: "Confirm" },
                    },
                    {
                      id: weirdBtnMsgId,
                      type: "button",
                      button: { payload: "UNEXPECTED_BUTTON", text: "Reschedule?" },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
    );
    expect(edgeRes.status).toBe(200);

    const unknownEvent = await prisma.messageEvent.findUnique({
      where: { providerEventId: `inbound:msg:${unknownCtxMsgId}` },
    });
    expect(unknownEvent?.eventType).toBe("BUTTON_CONFIRM");
    expect(unknownEvent?.appointmentId).toBeNull();
    expect(unknownEvent?.needsAttention).toBe(false);

    const weirdEvent = await prisma.messageEvent.findUnique({
      where: { providerEventId: `inbound:msg:${weirdBtnMsgId}` },
    });
    expect(weirdEvent?.eventType).toBe("TEXT_REPLY");
    expect(weirdEvent?.replyText).toBe("Reschedule?");
    expect(weirdEvent?.needsAttention).toBe(true);
  });
});
