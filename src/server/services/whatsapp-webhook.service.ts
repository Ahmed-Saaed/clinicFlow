import crypto from "node:crypto";
import type {
  AppointmentStatus,
  Locale,
  MessageEventType,
} from "@prisma/client";
import { getSystemDb } from "@/server/db/prisma";
import { getTenantDb, type TenantTx } from "@/server/db/tenant";
import { logger } from "@/server/lib/logger";
import { normalizePhoneE164 } from "@/server/lib/phone";
import { nowUtc } from "@/server/lib/time";
import {
  isStopKeyword,
  WHATSAPP_BUTTON_CANCEL_ID,
  WHATSAPP_BUTTON_CONFIRM_ID,
} from "@/server/lib/whatsapp-templates";

/**
 * Maximum accepted raw body size for inbound Meta webhooks (1 MB).
 */
export const MAX_WHATSAPP_WEBHOOK_BYTES = 1_048_576;

const SIGNATURE_HEADER_PATTERN = /^sha256=([0-9a-fA-F]{64})$/;

/**
 * Subset of Meta WhatsApp Cloud API webhook payload fields consumed by ClinicFlow.
 * Unknown or extra fields are ignored safely without failing the webhook.
 */
export interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        metadata?: {
          phone_number_id?: string;
        };
        statuses?: Array<{
          id?: string;
          status?: string;
          timestamp?: string;
          errors?: Array<{
            code?: number;
          }>;
        }>;
        messages?: Array<{
          id?: string;
          from?: string;
          timestamp?: string;
          type?: string;
          context?: {
            id?: string;
          };
          text?: {
            body?: string;
          };
          button?: {
            payload?: string;
            text?: string;
          };
          interactive?: {
            type?: string;
            button_reply?: {
              id?: string;
              title?: string;
            };
          };
        }>;
      };
    }>;
  }>;
}

export interface WebhookProcessSummary {
  eventsProcessed: number;
  duplicatesIgnored: number;
  changesIgnored: number;
}

/**
 * Verifies Meta's `hub.verify_token` on `GET /api/webhooks/whatsapp` using
 * SHA-256 digests and `crypto.timingSafeEqual` so timing never leaks token length
 * or contents.
 */
export function verifyWebhookToken(
  providedToken: string,
  expectedToken: string
): boolean {
  const providedDigest = crypto
    .createHash("sha256")
    .update(providedToken, "utf8")
    .digest();
  const expectedDigest = crypto
    .createHash("sha256")
    .update(expectedToken, "utf8")
    .digest();

  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

/**
 * Verifies Meta's `X-Hub-Signature-256` header (`sha256=<64 hex chars>`)
 * against the exact raw request bytes using HMAC-SHA256 and `crypto.timingSafeEqual`.
 */
export function verifyMetaWebhookSignature(
  rawBytes: Uint8Array | Buffer,
  signatureHeader: string | null,
  appSecret: string
): boolean {
  if (!signatureHeader) {
    return false;
  }

  const match = SIGNATURE_HEADER_PATTERN.exec(signatureHeader.trim());
  if (!match?.[1]) {
    return false;
  }

  const providedMac = Buffer.from(match[1], "hex");
  const expectedMac = crypto.createHmac("sha256", appSecret).update(rawBytes).digest();

  if (providedMac.length !== expectedMac.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedMac, expectedMac);
}

function parseMetaTimestamp(rawTimestamp: string | undefined): Date {
  if (!rawTimestamp) {
    return nowUtc();
  }
  const seconds = Number(rawTimestamp);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return nowUtc();
  }
  return new Date(seconds * 1000);
}

function tryNormalizeMetaSenderPhone(rawFrom: string | undefined): string | null {
  if (!rawFrom || rawFrom.trim().length === 0) {
    return null;
  }
  const withPlus = rawFrom.trim().startsWith("+")
    ? rawFrom.trim()
    : `+${rawFrom.trim()}`;
  try {
    return normalizePhoneE164(withPlus);
  } catch {
    return null;
  }
}

async function createFailureNotificationsInTx(
  tx: TenantTx,
  params: {
    clinicId: string;
    clinicDefaultLocale: Locale;
    reminderId: string;
    appointmentId: string;
    failureCode: string;
    templateName: string;
  }
): Promise<void> {
  const recipients = await tx.clinicMembership.findMany({
    where: {
      active: true,
      role: { in: ["OWNER", "DESK"] },
    },
    select: { userId: true },
  });

  if (recipients.length === 0) {
    return;
  }

  const title =
    params.clinicDefaultLocale === "AR"
      ? `فشل إرسال تذكير واتساب (${params.failureCode})`
      : `WhatsApp reminder failed (${params.failureCode})`;

  await tx.notification.createMany({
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
}

/**
 * Processes a single Meta delivery status webhook (`sent`, `delivered`, `read`,
 * `failed`) inside its own PostgreSQL transaction.
 */
async function processSingleStatusEvent(
  tx: TenantTx,
  clinic: { id: string; defaultLocale: Locale },
  status: NonNullable<
    NonNullable<
      NonNullable<
        NonNullable<MetaWebhookPayload["entry"]>[number]["changes"]
      >[number]["value"]
    >["statuses"]
  >[number]
): Promise<"processed" | "duplicate" | "ignored"> {
  if (!status.id || !status.status) {
    return "ignored";
  }

  const normalizedStatus = status.status.toLowerCase();
  let eventType: MessageEventType;
  if (normalizedStatus === "sent") {
    eventType = "SENT";
  } else if (normalizedStatus === "delivered") {
    eventType = "DELIVERED";
  } else if (normalizedStatus === "read") {
    eventType = "READ";
  } else if (normalizedStatus === "failed") {
    eventType = "FAILED";
  } else {
    return "ignored";
  }

  const providerEventId = `inbound:status:${status.id}:${normalizedStatus}`;
  const occurredAt = parseMetaTimestamp(status.timestamp);
  const rawErrorCode = status.errors?.[0]?.code;
  const errorCode =
    normalizedStatus === "failed"
      ? typeof rawErrorCode === "number"
        ? `META_${rawErrorCode}`
        : "META_FAILED"
      : null;

  const reminder = await tx.reminder.findUnique({
    where: { providerMessageId: status.id },
    select: {
      id: true,
      appointmentId: true,
      patientId: true,
      templateName: true,
    },
  });

  const inserted = await tx.messageEvent.createMany({
    data: [
      {
        clinicId: clinic.id,
        reminderId: reminder?.id ?? null,
        appointmentId: reminder?.appointmentId ?? null,
        patientId: reminder?.patientId ?? null,
        direction: "INBOUND",
        providerMessageId: status.id,
        providerEventId,
        eventType,
        replyText: null,
        needsAttention: false,
        payloadRedacted: {
          messageType: "status",
          metaStatus: normalizedStatus,
          errorCode,
          metaTimestamp: status.timestamp ?? null,
        },
        occurredAt,
      },
    ],
    skipDuplicates: true,
  });

  if (inserted.count === 0) {
    return "duplicate";
  }

  if (!reminder) {
    return "processed";
  }

  if (eventType === "SENT") {
    await tx.reminder.updateMany({
      where: {
        id: reminder.id,
        status: "SCHEDULED",
      },
      data: { status: "SENT" },
    });
  } else if (eventType === "DELIVERED") {
    await tx.reminder.updateMany({
      where: {
        id: reminder.id,
        status: { in: ["SCHEDULED", "SENT"] },
      },
      data: { status: "DELIVERED" },
    });
  } else if (eventType === "READ") {
    await tx.reminder.updateMany({
      where: {
        id: reminder.id,
        status: { in: ["SCHEDULED", "SENT", "DELIVERED"] },
      },
      data: { status: "READ" },
    });
  } else if (eventType === "FAILED") {
    const failureCode = errorCode ?? "META_FAILED";
    const updated = await tx.reminder.updateMany({
      where: {
        id: reminder.id,
        status: { in: ["SCHEDULED", "SENT"] },
      },
      data: {
        status: "FAILED",
        failureCode,
      },
    });

    if (updated.count > 0) {
      await createFailureNotificationsInTx(tx, {
        clinicId: clinic.id,
        clinicDefaultLocale: clinic.defaultLocale,
        reminderId: reminder.id,
        appointmentId: reminder.appointmentId,
        failureCode,
        templateName: reminder.templateName,
      });
    }
  }

  return "processed";
}

/**
 * Processes a single inbound WhatsApp message (Confirm/Cancel quick reply,
 * Arabic/English STOP keyword, or free text) inside its own PostgreSQL transaction.
 */
async function processSingleMessageEvent(
  tx: TenantTx,
  clinic: { id: string; defaultLocale: Locale },
  message: NonNullable<
    NonNullable<
      NonNullable<
        NonNullable<MetaWebhookPayload["entry"]>[number]["changes"]
      >[number]["value"]
    >["messages"]
  >[number]
): Promise<"processed" | "duplicate" | "ignored"> {
  if (!message.id) {
    return "ignored";
  }

  const providerEventId = `inbound:msg:${message.id}`;
  const occurredAt = parseMetaTimestamp(message.timestamp);
  const contextId = message.context?.id?.trim() || null;
  const messageType = message.type ?? "unknown";

  const buttonPayload =
    messageType === "button"
      ? (message.button?.payload?.trim() ?? null)
      : messageType === "interactive"
        ? (message.interactive?.button_reply?.id?.trim() ?? null)
        : null;

  const isConfirmButton = buttonPayload === WHATSAPP_BUTTON_CONFIRM_ID;
  const isCancelButton = buttonPayload === WHATSAPP_BUTTON_CANCEL_ID;

  const matchedReminder = contextId
    ? await tx.reminder.findUnique({
        where: { providerMessageId: contextId },
        select: {
          id: true,
          appointmentId: true,
          patientId: true,
        },
      })
    : null;

  // 1. Confirm or Cancel quick-reply / interactive button (strictly matched by context.id).
  if (isConfirmButton || isCancelButton) {
    const eventType: MessageEventType = isConfirmButton
      ? "BUTTON_CONFIRM"
      : "BUTTON_CANCEL";

    if (!matchedReminder) {
      const inserted = await tx.messageEvent.createMany({
        data: [
          {
            clinicId: clinic.id,
            reminderId: null,
            appointmentId: null,
            patientId: null,
            direction: "INBOUND",
            providerMessageId: contextId,
            providerEventId,
            eventType,
            replyText: null,
            needsAttention: false,
            payloadRedacted: {
              messageType,
              buttonId: buttonPayload,
              metaTimestamp: message.timestamp ?? null,
            },
            occurredAt,
          },
        ],
        skipDuplicates: true,
      });

      return inserted.count === 0 ? "duplicate" : "processed";
    }

    const appointment = await tx.appointment.findUnique({
      where: { id: matchedReminder.appointmentId },
      select: { id: true, status: true },
    });

    const currentStatus: AppointmentStatus | null = appointment?.status ?? null;
    const isTerminalMismatch =
      currentStatus === "SEEN" ||
      currentStatus === "NO_SHOW" ||
      (isConfirmButton && currentStatus === "CANCELLED");

    const inserted = await tx.messageEvent.createMany({
      data: [
        {
          clinicId: clinic.id,
          reminderId: matchedReminder.id,
          appointmentId: matchedReminder.appointmentId,
          patientId: matchedReminder.patientId,
          direction: "INBOUND",
          providerMessageId: contextId,
          providerEventId,
          eventType,
          replyText: null,
          needsAttention: isTerminalMismatch,
          payloadRedacted: {
            messageType,
            buttonId: buttonPayload,
            metaTimestamp: message.timestamp ?? null,
          },
          occurredAt,
        },
      ],
      skipDuplicates: true,
    });

    if (inserted.count === 0) {
      return "duplicate";
    }

    const now = nowUtc();

    if (isConfirmButton && currentStatus === "BOOKED") {
      const updated = await tx.appointment.updateMany({
        where: {
          id: matchedReminder.appointmentId,
          status: "BOOKED",
        },
        data: {
          status: "CONFIRMED",
          statusChangedAt: now,
          statusChangedByUserId: null,
          statusChangeSource: "WEBHOOK",
        },
      });

      if (updated.count > 0) {
        await tx.auditLog.create({
          data: {
            clinicId: clinic.id,
            actorUserId: null,
            actorSource: "WEBHOOK",
            action: "appointment.confirmed_via_whatsapp",
            entityType: "appointment",
            entityId: matchedReminder.appointmentId,
            metadata: {
              reminderId: matchedReminder.id,
              previousStatus: "BOOKED",
              nextStatus: "CONFIRMED",
            },
          },
        });
      }
    } else if (
      isCancelButton &&
      (currentStatus === "BOOKED" || currentStatus === "CONFIRMED")
    ) {
      const updated = await tx.appointment.updateMany({
        where: {
          id: matchedReminder.appointmentId,
          status: { in: ["BOOKED", "CONFIRMED"] },
        },
        data: {
          status: "CANCELLED",
          statusChangedAt: now,
          statusChangedByUserId: null,
          statusChangeSource: "WEBHOOK",
        },
      });

      if (updated.count > 0) {
        await tx.reminder.updateMany({
          where: {
            appointmentId: matchedReminder.appointmentId,
            status: "SCHEDULED",
          },
          data: {
            status: "CANCELLED",
            skipReason: "APPOINTMENT_CANCELLED",
          },
        });

        await tx.auditLog.create({
          data: {
            clinicId: clinic.id,
            actorUserId: null,
            actorSource: "WEBHOOK",
            action: "appointment.cancelled_via_whatsapp",
            entityType: "appointment",
            entityId: matchedReminder.appointmentId,
            metadata: {
              reminderId: matchedReminder.id,
              previousStatus: currentStatus,
              nextStatus: "CANCELLED",
            },
          },
        });
      }
    }

    return "processed";
  }

  // Helper to resolve patient either from matched reminder or clinic phone lookup.
  const resolvePatientId = async (): Promise<string | null> => {
    if (matchedReminder?.patientId) {
      return matchedReminder.patientId;
    }
    const normalizedPhone = tryNormalizeMetaSenderPhone(message.from);
    if (!normalizedPhone) {
      return null;
    }
    const patient = await tx.patient.findUnique({
      where: {
        clinicId_phoneE164: {
          clinicId: clinic.id,
          phoneE164: normalizedPhone,
        },
      },
      select: { id: true },
    });
    return patient?.id ?? null;
  };

  // 2. Whole-message Arabic/English STOP keyword opt-out.
  const rawTextBody = messageType === "text" ? (message.text?.body ?? "") : "";

  if (messageType === "text" && isStopKeyword(rawTextBody)) {
    const patientId = await resolvePatientId();

    const inserted = await tx.messageEvent.createMany({
      data: [
        {
          clinicId: clinic.id,
          reminderId: matchedReminder?.id ?? null,
          appointmentId: matchedReminder?.appointmentId ?? null,
          patientId,
          direction: "INBOUND",
          providerMessageId: contextId,
          providerEventId,
          eventType: "STOP_KEYWORD",
          replyText: null,
          needsAttention: false,
          payloadRedacted: {
            messageType: "text",
            metaTimestamp: message.timestamp ?? null,
          },
          occurredAt,
        },
      ],
      skipDuplicates: true,
    });

    if (inserted.count === 0) {
      return "duplicate";
    }

    if (patientId) {
      const now = nowUtc();

      await tx.patient.update({
        where: { id: patientId },
        data: {
          messagingOptedOut: true,
          messagingOptedOutAt: now,
        },
      });

      await tx.patientConsent.create({
        data: {
          clinicId: clinic.id,
          patientId,
          purpose: "APPOINTMENT_ADMIN",
          granted: false,
          source: "WHATSAPP_STOP",
          recordedByUserId: null,
          recordedAt: now,
        },
      });

      await tx.reminder.updateMany({
        where: {
          patientId,
          status: "SCHEDULED",
        },
        data: {
          status: "CANCELLED",
          skipReason: "OPTED_OUT",
        },
      });

      await tx.auditLog.create({
        data: {
          clinicId: clinic.id,
          actorUserId: null,
          actorSource: "WEBHOOK",
          action: "patient.opted_out_via_whatsapp",
          entityType: "patient",
          entityId: patientId,
          metadata: {
            source: "WHATSAPP_STOP",
            reminderId: matchedReminder?.id ?? null,
          },
        },
      });
    }

    return "processed";
  }

  // 3. Unrecognized button payload or unhandled free text reply -> needsAttention = true.
  const patientId = await resolvePatientId();
  const verbatimReplyText =
    messageType === "text"
      ? rawTextBody
      : messageType === "button"
        ? (message.button?.text ?? message.button?.payload ?? "")
        : messageType === "interactive"
          ? (message.interactive?.button_reply?.title ??
            message.interactive?.button_reply?.id ??
            "")
          : "";

  const inserted = await tx.messageEvent.createMany({
    data: [
      {
        clinicId: clinic.id,
        reminderId: matchedReminder?.id ?? null,
        appointmentId: matchedReminder?.appointmentId ?? null,
        patientId,
        direction: "INBOUND",
        providerMessageId: contextId,
        providerEventId,
        eventType: "TEXT_REPLY",
        replyText: verbatimReplyText.length > 0 ? verbatimReplyText : null,
        needsAttention: true,
        payloadRedacted: {
          messageType,
          buttonId: buttonPayload,
          metaTimestamp: message.timestamp ?? null,
        },
        occurredAt,
      },
    ],
    skipDuplicates: true,
  });

  return inserted.count === 0 ? "duplicate" : "processed";
}

/**
 * Processes a verified Meta WhatsApp Cloud API webhook payload.
 *
 * Resolves `clinicId` per `change` via `Clinic.whatsappPhoneNumberId` (ignoring
 * unknown or demo clinics), then runs each inbound status and message event in
 * its own isolated PostgreSQL transaction with `createMany({ skipDuplicates: true })`
 * so duplicate deliveries never abort a transaction or double-apply mutations.
 */
export async function processMetaWebhookPayload(
  payload: MetaWebhookPayload,
  requestId: string
): Promise<WebhookProcessSummary> {
  const systemDb = getSystemDb();
  let eventsProcessed = 0;
  let duplicatesIgnored = 0;
  let changesIgnored = 0;

  const entries = Array.isArray(payload.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];

    for (const change of changes) {
      if (change.field !== "messages") {
        changesIgnored += 1;
        logger.warn(
          { requestId, field: change.field ?? "unknown" },
          "Ignoring non-messages WhatsApp webhook change"
        );
        continue;
      }

      const phoneNumberId = change.value?.metadata?.phone_number_id?.trim();
      if (!phoneNumberId) {
        changesIgnored += 1;
        logger.warn(
          { requestId },
          "Ignoring WhatsApp webhook change missing metadata.phone_number_id"
        );
        continue;
      }

      const clinic = await systemDb.clinic.findUnique({
        where: { whatsappPhoneNumberId: phoneNumberId },
        select: {
          id: true,
          defaultLocale: true,
          isDemo: true,
        },
      });

      if (!clinic || clinic.isDemo) {
        changesIgnored += 1;
        logger.warn(
          { requestId, isDemo: clinic?.isDemo ?? false },
          "Ignoring WhatsApp webhook change for unknown or demo clinic"
        );
        continue;
      }

      const tenantDb = getTenantDb({
        clinicId: clinic.id,
        userId: "system",
        role: "OPERATOR",
      });

      const statuses = Array.isArray(change.value?.statuses)
        ? change.value.statuses
        : [];
      for (const status of statuses) {
        const outcome = await tenantDb.$transaction((tx) =>
          processSingleStatusEvent(tx, clinic, status)
        );
        if (outcome === "processed") {
          eventsProcessed += 1;
        } else if (outcome === "duplicate") {
          duplicatesIgnored += 1;
        }
      }

      const messages = Array.isArray(change.value?.messages)
        ? change.value.messages
        : [];
      for (const message of messages) {
        const outcome = await tenantDb.$transaction((tx) =>
          processSingleMessageEvent(tx, clinic, message)
        );
        if (outcome === "processed") {
          eventsProcessed += 1;
        } else if (outcome === "duplicate") {
          duplicatesIgnored += 1;
        }
      }
    }
  }

  return {
    eventsProcessed,
    duplicatesIgnored,
    changesIgnored,
  };
}
