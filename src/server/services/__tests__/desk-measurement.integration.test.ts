import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as appointmentPatch } from "@/app/api/appointments/[appointmentId]/route";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { GET as deskGet } from "@/app/api/desk/route";
import { GET as needsAttentionGet } from "@/app/api/desk/needs-attention/route";
import { POST as resolveAttentionPost } from "@/app/api/desk/needs-attention/[eventId]/resolve/route";
import { GET as measurementExportGet } from "@/app/api/measurement/message-log/export/route";
import { GET as measurementLogGet } from "@/app/api/measurement/message-log/route";
import { GET as measurementSummaryGet } from "@/app/api/measurement/summary/route";
import { resetAuthCache } from "@/server/auth/auth";
import { resetServerEnvCache } from "@/server/lib/env";
import {
  addDaysToCairoDateString,
  getCairoDayBounds,
  getTodayCairoDateString,
  parseCairoDateTime,
  toClinicLocalDate,
} from "@/server/lib/time";
import { provisionClinic } from "../../../../scripts/provision-clinic";

const BASE_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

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

  if (response.status !== 200) {
    throw new Error(`Sign-in failed for ${email}: status ${response.status}`);
  }

  return extractCookieHeader(response);
}

describe("Desk screen & Reminder measurement integration (Spec 0006)", () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);
  const password = "DeskMeasurePassword!2027";

  let clinicAId = "";
  let clinicBId = "";
  let ownerAId = "";
  let deskAId = "";
  let ownerBId = "";

  let ownerACookie = "";
  let deskACookie = "";
  let ownerBCookie = "";

  let doctorA1Id = "";
  let doctorA2Id = "";
  let patientA1Id = "";
  let patientA2Id = "";
  let todayFutureApptId = "";
  let openAttentionEventId = "";
  let outboundSentEventId = "";

  const todayCairo = getTodayCairoDateString();
  const tomorrowCairo = addDaysToCairoDateString(todayCairo, 1);

  beforeAll(async () => {
    resetServerEnvCache();
    resetAuthCache();

    const ownerAEmail = `owner-desk-a-${suffix}@clinicflow.example`;
    const deskAEmail = `desk-a-${suffix}@clinicflow.example`;
    const ownerBEmail = `owner-desk-b-${suffix}@clinicflow.example`;

    const provA = await provisionClinic(prisma, {
      clinicName: `Desk Clinic A ${suffix}`,
      clinicSlug: `desk-clinic-a-${suffix}`,
      ownerEmail: ownerAEmail,
      ownerName: "Owner A",
      ownerPassword: password,
      defaultLocale: "AR",
    });
    clinicAId = provA.clinicId;
    ownerAId = provA.ownerUserId;

    // Create Clinic B for tenant isolation checks
    const provB = await provisionClinic(prisma, {
      clinicName: `Desk Clinic B ${suffix}`,
      clinicSlug: `desk-clinic-b-${suffix}`,
      ownerEmail: ownerBEmail,
      ownerName: "Owner B",
      ownerPassword: password,
      defaultLocale: "EN",
    });
    clinicBId = provB.clinicId;
    ownerBId = provB.ownerUserId;

    // Create Desk user directly in Clinic A (no throwaway clinic needed)
    const passwordHash = await hashPassword(password);
    const deskUser = await prisma.user.create({
      data: {
        email: deskAEmail,
        emailVerified: true,
        displayName: "Desk Staff A",
        status: "ACTIVE",
      },
    });
    deskAId = deskUser.id;
    await prisma.account.create({
      data: {
        accountId: deskAId,
        providerId: "credential",
        userId: deskAId,
        password: passwordHash,
      },
    });
    await prisma.clinicMembership.create({
      data: {
        clinicId: clinicAId,
        userId: deskAId,
        role: "DESK",
        permissions: [],
      },
    });

    ownerACookie = await signIn(ownerAEmail, password);
    deskACookie = await signIn(deskAEmail, password);
    ownerBCookie = await signIn(ownerBEmail, password);

    const [doc1, doc2] = await Promise.all([
      prisma.doctor.create({
        data: {
          clinicId: clinicAId,
          displayName: "Dr. Mona Hassan",
          active: true,
        },
      }),
      prisma.doctor.create({
        data: {
          clinicId: clinicAId,
          displayName: "Dr. Karim Adel",
          active: true,
        },
      }),
    ]);
    doctorA1Id = doc1.id;
    doctorA2Id = doc2.id;

    const [pat1, pat2] = await Promise.all([
      prisma.patient.create({
        data: {
          clinicId: clinicAId,
          fullName: "سارة علي",
          phoneE164: "+201001234567",
          preferredLocale: "AR",
        },
      }),
      prisma.patient.create({
        data: {
          clinicId: clinicAId,
          fullName: "Omar Tarek",
          phoneE164: "+201112223344",
          preferredLocale: "EN",
        },
      }),
    ]);
    patientA1Id = pat1.id;
    patientA2Id = pat2.id;

    // Create an appointment tomorrow (guaranteed future) and one today
    const tomorrowSlot = parseCairoDateTime(tomorrowCairo, "10:00");
    const todayStart = getCairoDayBounds(todayCairo).startUtc;
    const todayMidday = new Date(todayStart.getTime() + 12 * 60 * 60 * 1000);

    const apptTomorrow = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patientA1Id,
        doctorId: doctorA1Id,
        startsAt: tomorrowSlot,
        status: "BOOKED",
      },
    });
    todayFutureApptId = apptTomorrow.id;

    const apptToday = await prisma.appointment.create({
      data: {
        clinicId: clinicAId,
        patientId: patientA2Id,
        doctorId: doctorA2Id,
        startsAt: todayMidday,
        status: "CONFIRMED",
      },
    });

    const sentAtToday = new Date(todayStart.getTime() + 6 * 60 * 60 * 1000);
    const sendDateToday = toClinicLocalDate(sentAtToday);

    // 1. Sent reminder confirmed via inbound button NEXT morning (outside today-only range)
    const remConfirmed = await prisma.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: apptTomorrow.id,
        patientId: patientA1Id,
        templateName: "appointment_reminder",
        templateVersion: "v1",
        language: "AR",
        scheduledFor: sentAtToday,
        sendDate: sendDateToday,
        sentAt: sentAtToday,
        status: "READ",
        providerMessageId: `wamid.conf.${suffix}`,
      },
    });

    // 2. Sent reminder with no reply
    const remNoReply = await prisma.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: apptToday.id,
        patientId: patientA2Id,
        templateName: "appointment_reminder",
        templateVersion: "v1",
        language: "EN",
        scheduledFor: sentAtToday,
        sendDate: sendDateToday,
        sentAt: sentAtToday,
        status: "SENT",
        providerMessageId: `wamid.noreply.${suffix}`,
      },
    });

    // 3. Sync-failed manual resend reminder (sentAt = null)
    await prisma.reminder.create({
      data: {
        clinicId: clinicAId,
        appointmentId: apptToday.id,
        patientId: patientA2Id,
        templateName: "appointment_reminder",
        templateVersion: "v1",
        language: "EN",
        scheduledFor: sentAtToday,
        sendDate: sendDateToday,
        sentAt: null,
        isManualResend: true,
        status: "FAILED",
        failureCode: "131026",
      },
    });

    // Outbound SENT event (never flagged)
    const sentEv = await prisma.messageEvent.create({
      data: {
        clinicId: clinicAId,
        reminderId: remNoReply.id,
        appointmentId: apptToday.id,
        patientId: patientA2Id,
        direction: "OUTBOUND",
        eventType: "SENT",
        providerEventId: `evt.sent.${suffix}`,
        needsAttention: false,
        occurredAt: sentAtToday,
      },
    });
    outboundSentEventId = sentEv.id;

    // Inbound confirm button arriving the NEXT day (unbounded attribution test)
    const nextMorningUtc = new Date(
      getCairoDayBounds(tomorrowCairo).startUtc.getTime() + 8 * 60 * 60 * 1000
    );
    await prisma.messageEvent.create({
      data: {
        clinicId: clinicAId,
        reminderId: remConfirmed.id,
        appointmentId: apptTomorrow.id,
        patientId: patientA1Id,
        direction: "INBOUND",
        eventType: "BUTTON_CONFIRM",
        providerEventId: `evt.confirm.${suffix}`,
        needsAttention: false,
        occurredAt: nextMorningUtc,
      },
    });

    // Inbound free-text reply needing attention with formula-like text for CSV safety test
    const attentionEv = await prisma.messageEvent.create({
      data: {
        clinicId: clinicAId,
        reminderId: remConfirmed.id,
        appointmentId: apptTomorrow.id,
        patientId: patientA1Id,
        direction: "INBOUND",
        eventType: "TEXT_REPLY",
        providerEventId: `evt.text.${suffix}`,
        replyText: " =CMD() ممكن نأجل الموعد نص ساعة؟",
        needsAttention: true,
        occurredAt: sentAtToday,
      },
    });
    openAttentionEventId = attentionEv.id;
  });

  afterAll(async () => {
    const clinicIds = [clinicAId, clinicBId].filter(Boolean);
    const userIds = [ownerAId, deskAId, ownerBId].filter(Boolean);

    if (clinicIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.messageEvent.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.reminder.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.appointment.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.patient.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.doctor.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.clinicMembership.deleteMany({
        where: { clinicId: { in: clinicIds } },
      });
      await prisma.clinic.deleteMany({
        where: { id: { in: clinicIds } },
      });
    }

    if (userIds.length > 0) {
      await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.account.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }

    await prisma.$disconnect();
  });

  it("GET /api/desk returns day-scoped summary, latest reminder, phone search, and embedded needsAttentionPreview (AC-1)", async () => {
    const res = await deskGet(
      new Request(`${BASE_URL}/api/desk?day=tomorrow&q=01001234567`, {
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({}) }
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.day).toBe("tomorrow");
    expect(body.dateCairo).toBe(tomorrowCairo);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].patient.fullName).toBe("سارة علي");
    expect(body.items[0].latestReminder.status).toBe("READ");
    expect(body.needsAttentionCount).toBe(1);
    expect(body.needsAttentionPreview).toHaveLength(1);
    expect(body.needsAttentionPreview[0].replyText).toContain("ممكن نأجل الموعد");
  });

  it("resolves flagged needs-attention idempotently with 1 AuditLog and returns 409 for never-flagged events (AC-3)", async () => {
    // 1. Never-flagged event -> 409
    const conflictRes = await resolveAttentionPost(
      new Request(
        `${BASE_URL}/api/desk/needs-attention/${outboundSentEventId}/resolve`,
        { method: "POST", headers: { cookie: ownerACookie } }
      ),
      { params: Promise.resolve({ eventId: outboundSentEventId }) }
    );
    expect(conflictRes.status).toBe(409);

    // 2. Clinic B cannot resolve Clinic A's event -> 404
    const crossTenantRes = await resolveAttentionPost(
      new Request(
        `${BASE_URL}/api/desk/needs-attention/${openAttentionEventId}/resolve`,
        { method: "POST", headers: { cookie: ownerBCookie } }
      ),
      { params: Promise.resolve({ eventId: openAttentionEventId }) }
    );
    expect(crossTenantRes.status).toBe(404);

    // 3. First resolve succeeds and writes 1 AuditLog
    const firstResolve = await resolveAttentionPost(
      new Request(
        `${BASE_URL}/api/desk/needs-attention/${openAttentionEventId}/resolve`,
        { method: "POST", headers: { cookie: ownerACookie } }
      ),
      { params: Promise.resolve({ eventId: openAttentionEventId }) }
    );
    expect(firstResolve.status).toBe(200);
    const firstJson = await firstResolve.json();
    expect(firstJson.needsAttention).toBe(false);
    expect(firstJson.attentionResolvedAt).toBeTruthy();

    // 4. Second resolve is idempotent 200 with zero extra AuditLog entries
    const secondResolve = await resolveAttentionPost(
      new Request(
        `${BASE_URL}/api/desk/needs-attention/${openAttentionEventId}/resolve`,
        { method: "POST", headers: { cookie: ownerACookie } }
      ),
      { params: Promise.resolve({ eventId: openAttentionEventId }) }
    );
    expect(secondResolve.status).toBe(200);

    const auditCount = await prisma.auditLog.count({
      where: {
        clinicId: clinicAId,
        action: "message_event.attention_resolved",
        entityId: openAttentionEventId,
      },
    });
    expect(auditCount).toBe(1);

    // 5. includeResolved=true returns the resolved item while openCount === 0
    const attentionRes = await needsAttentionGet(
      new Request(`${BASE_URL}/api/desk/needs-attention?includeResolved=true`, {
        headers: { cookie: ownerACookie },
      }),
      { params: Promise.resolve({}) }
    );
    expect(attentionRes.status).toBe(200);
    const attentionJson = await attentionRes.json();
    expect(attentionJson.openCount).toBe(0);
    expect(
      attentionJson.items.some((i: { id: string }) => i.id === openAttentionEventId)
    ).toBe(true);
  });

  it("refuses marking a future appointment as NO_SHOW with 422 (AC-4)", async () => {
    const res = await appointmentPatch(
      new Request(`${BASE_URL}/api/appointments/${todayFutureApptId}`, {
        method: "PATCH",
        headers: {
          cookie: ownerACookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "NO_SHOW" }),
      }),
      { params: Promise.resolve({ appointmentId: todayFutureApptId }) }
    );
    expect(res.status).toBe(422);
  });

  it("reconciles Measurement cohort across unbounded reply times and rejects foreign doctorId with 404 (AC-6)", async () => {
    // Foreign doctorId -> 404 for Clinic B
    const foreignDocRes = await measurementSummaryGet(
      new Request(
        `${BASE_URL}/api/measurement/summary?from=${todayCairo}&to=${todayCairo}&doctorId=${doctorA1Id}`,
        { headers: { cookie: ownerBCookie } }
      ),
      { params: Promise.resolve({}) }
    );
    expect(foreignDocRes.status).toBe(404);

    // Single-day today summary for Clinic A:
    // 2 sent reminders today (1 confirmed tomorrow morning, 1 no reply) + 1 sync failed (sentAt=null)
    const summaryRes = await measurementSummaryGet(
      new Request(
        `${BASE_URL}/api/measurement/summary?from=${todayCairo}&to=${todayCairo}`,
        { headers: { cookie: ownerACookie } }
      ),
      { params: Promise.resolve({}) }
    );
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.headers.get("cache-control")).toBe("no-store");
    const summary = await summaryRes.json();

    expect(summary.cohort.sent).toBe(2);
    expect(summary.cohort.confirmed).toBe(1);
    expect(summary.cohort.cancelled).toBe(0);
    expect(summary.cohort.noReply).toBe(1);
    expect(summary.cohort.sent).toBe(
      summary.cohort.confirmed + summary.cohort.cancelled + summary.cohort.noReply
    );
    expect(summary.delivery.failed).toBe(1);
    expect(summary.appointments.noShowRatePercent).toBeNull();
    expect(summary.dailyBreakdown).toHaveLength(1);
  });

  it("gates CSV export to OWNER/OPERATOR/audit.read, neutralizes formulas, and writes AuditLog (AC-7)", async () => {
    // DESK without audit.read -> 403
    const deskExportRes = await measurementExportGet(
      new Request(
        `${BASE_URL}/api/measurement/message-log/export?from=${todayCairo}&to=${tomorrowCairo}`,
        { headers: { cookie: deskACookie } }
      ),
      { params: Promise.resolve({}) }
    );
    expect(deskExportRes.status).toBe(403);

    // Paginated log works for DESK (appointments.reminders.read)
    const deskLogRes = await measurementLogGet(
      new Request(
        `${BASE_URL}/api/measurement/message-log?from=${todayCairo}&to=${tomorrowCairo}`,
        { headers: { cookie: deskACookie } }
      ),
      { params: Promise.resolve({}) }
    );
    expect(deskLogRes.status).toBe(200);

    // OWNER export succeeds with BOM, CRLF, nosniff, no-store, neutralized formulas, and AuditLog
    const ownerExportRes = await measurementExportGet(
      new Request(
        `${BASE_URL}/api/measurement/message-log/export?from=${todayCairo}&to=${tomorrowCairo}`,
        { headers: { cookie: ownerACookie } }
      ),
      { params: Promise.resolve({}) }
    );
    expect(ownerExportRes.status).toBe(200);
    expect(ownerExportRes.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(ownerExportRes.headers.get("cache-control")).toBe("no-store");
    expect(ownerExportRes.headers.get("x-content-type-options")).toBe("nosniff");

    const rawBytes = new Uint8Array(await ownerExportRes.arrayBuffer());
    // Verify raw UTF-8 BOM bytes (0xEF 0xBB 0xBF) on the wire (Response.text() strips BOM per Fetch spec).
    expect(Array.from(rawBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(rawBytes);
    expect(csvText.startsWith("\uFEFF")).toBe(true);
    expect(csvText.includes("\r\n")).toBe(true);
    expect(csvText).toContain("'+201001234567");
    expect(csvText).toContain("' =CMD() ممكن نأجل الموعد نص ساعة؟");

    const exportAudit = await prisma.auditLog.findFirst({
      where: {
        clinicId: clinicAId,
        action: "message_log.exported",
      },
      orderBy: { createdAt: "desc" },
    });
    expect(exportAudit).not.toBeNull();
    expect(exportAudit?.actorUserId).toBe(ownerAId);
  });
});
