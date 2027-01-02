import crypto from "node:crypto";
import { Writable } from "node:stream";
import pino from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getDefaultMockWhatsAppProvider,
  getWhatsAppProvider,
  MetaWhatsAppProvider,
  PermanentProviderError,
  setWhatsAppProviderOverride,
  TransientProviderError,
} from "@/server/integrations/whatsapp";
import {
  getInngestEnv,
  getWhatsAppProviderEnv,
  getWhatsAppWebhookEnv,
  resetServerEnvCache,
} from "@/server/lib/env";
import { EnvError, RateLimitError } from "@/server/lib/errors";
import {
  APPOINTMENT_REMINDER_TEMPLATE_NAME,
  APPOINTMENT_REMINDER_TEMPLATE_VERSION,
  isStopKeyword,
  normalizeStopCandidate,
  renderAppointmentReminderTemplate,
  WHATSAPP_BUTTON_CANCEL_ID,
  WHATSAPP_BUTTON_CONFIRM_ID,
} from "@/server/lib/whatsapp-templates";
import {
  verifyMetaWebhookSignature,
  verifyWebhookToken,
} from "@/server/services/whatsapp-webhook.service";

describe("WhatsApp reminder templates and STOP normalizer", () => {
  it("renders Arabic and English appointment_reminder_v1 templates with Cairo 12-hour time and doctor fallback", () => {
    // 2027-01-15T16:30:00Z = 2027-01-15 6:30 PM in Africa/Cairo (UTC+2 in January)
    const startsAt = new Date("2027-01-15T16:30:00.000Z");

    const ar = renderAppointmentReminderTemplate({
      language: "AR",
      patientName: "أحمد علي",
      clinicName: "عيادة النيل",
      doctorDisplayName: null,
      startsAt,
    });

    expect(ar.templateName).toBe(APPOINTMENT_REMINDER_TEMPLATE_NAME);
    expect(ar.templateVersion).toBe(APPOINTMENT_REMINDER_TEMPLATE_VERSION);
    expect(ar.metaLanguageCode).toBe("ar");
    expect(ar.bodyParameters[0]).toBe("أحمد علي");
    expect(ar.bodyParameters[1]).toBe("عيادة النيل");
    expect(ar.bodyParameters[2]).toBe("العيادة");
    expect(ar.bodyParameters[3]).toContain("6:30 م");
    expect(ar.bodyText).toContain("أحمد علي");
    expect(ar.bodyText).toContain("العيادة");
    expect(ar.buttons.map((b) => b.id)).toEqual([
      WHATSAPP_BUTTON_CONFIRM_ID,
      WHATSAPP_BUTTON_CANCEL_ID,
    ]);

    const en = renderAppointmentReminderTemplate({
      language: "EN",
      patientName: "Mona Hassan",
      clinicName: "Nile Clinic",
      doctorDisplayName: "Dr. Karim",
      startsAt,
    });

    expect(en.metaLanguageCode).toBe("en");
    expect(en.bodyParameters[2]).toBe("Dr. Karim");
    expect(en.bodyParameters[3]).toContain("6:30 pm");
    expect(en.bodyText).toContain("Mona Hassan");
    expect(en.bodyText).toContain("Dr. Karim");
    expect(en.buttons).toEqual([
      { id: WHATSAPP_BUTTON_CONFIRM_ID, label: "Confirm" },
      { id: WHATSAPP_BUTTON_CANCEL_ID, label: "Cancel" },
    ]);

    const enFallback = renderAppointmentReminderTemplate({
      language: "EN",
      patientName: "Mona Hassan",
      clinicName: "Nile Clinic",
      doctorDisplayName: "   ",
      startsAt,
    });
    expect(enFallback.bodyParameters[2]).toBe("the clinic");
  });

  it("matches standalone Arabic and English STOP keywords after diacritic, alef, and punctuation normalization", () => {
    expect(isStopKeyword("STOP")).toBe(true);
    expect(isStopKeyword("  stop!  ")).toBe(true);
    expect(isStopKeyword("Unsubscribe.")).toBe(true);
    expect(isStopKeyword("إلغاء")).toBe(true);
    expect(isStopKeyword("الغاء")).toBe(true);
    expect(isStopKeyword("إِلْغَاء!")).toBe(true);
    expect(isStopKeyword("توقف")).toBe(true);
    expect(isStopKeyword("تَوَقُّف؟")).toBe(true);
    expect(isStopKeyword("إيقاف")).toBe(true);
    expect(isStopKeyword("ايقاف")).toBe(true);
    expect(normalizeStopCandidate("أإآ")).toBe("ااا");

    // Full sentences must NOT opt out the patient.
    expect(isStopKeyword("أريد إلغاء موعدي")).toBe(false);
    expect(isStopKeyword("Please stop calling me at work")).toBe(false);
    expect(isStopKeyword("   ")).toBe(false);
  });
});

describe("WhatsApp webhook signature and token verification", () => {
  it("verifies raw-byte HMAC-SHA256 signatures and rejects missing, malformed, or tampered values", () => {
    const secret = "super-secret-meta-app-secret";
    const rawBody = Buffer.from(
      JSON.stringify({ object: "whatsapp_business_account" }),
      "utf8"
    );
    const validHex = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

    expect(verifyMetaWebhookSignature(rawBody, `sha256=${validHex}`, secret)).toBe(
      true
    );
    expect(verifyMetaWebhookSignature(rawBody, null, secret)).toBe(false);
    expect(verifyMetaWebhookSignature(rawBody, validHex, secret)).toBe(false);
    expect(verifyMetaWebhookSignature(rawBody, "sha256=deadbeef", secret)).toBe(false);
    expect(
      verifyMetaWebhookSignature(
        Buffer.from('{"tampered":true}'),
        `sha256=${validHex}`,
        secret
      )
    ).toBe(false);
  });

  it("verifies webhook verify tokens in constant time regardless of length", () => {
    expect(verifyWebhookToken("my-verify-token", "my-verify-token")).toBe(true);
    expect(verifyWebhookToken("short", "my-verify-token")).toBe(false);
    expect(verifyWebhookToken("my-verify-tokeX", "my-verify-token")).toBe(false);
  });
});

describe("WhatsApp environment validators and Meta provider adapter", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...originalEnv };
    resetServerEnvCache();
    vi.restoreAllMocks();
  });

  it("validates provider and webhook env lazily and fails loudly when missing", () => {
    delete process.env.WHATSAPP_PROVIDER_MODE;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_APP_SECRET;
    delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    resetServerEnvCache();

    expect(getWhatsAppProviderEnv()).toEqual({
      mode: "mock",
      apiVersion: "v21.0",
      accessToken: null,
    });

    expect(() => getWhatsAppWebhookEnv()).toThrow(EnvError);

    process.env.WHATSAPP_PROVIDER_MODE = "meta";
    resetServerEnvCache();
    expect(() => getWhatsAppProviderEnv()).toThrow(EnvError);
  });

  it("strips leading + on Meta Cloud API requests and classifies transient vs permanent errors", async () => {
    process.env.WHATSAPP_PROVIDER_MODE = "meta";
    process.env.WHATSAPP_API_VERSION = "v21.0";
    process.env.WHATSAPP_ACCESS_TOKEN = "meta-test-token";
    resetServerEnvCache();

    const provider = new MetaWhatsAppProvider();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 1. Success response
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [{ id: "wamid.meta.123" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );

    const result = await provider.sendTemplateMessage({
      reminderId: "rem-1",
      phoneNumberId: "100200300",
      toPhoneE164: "+201012345678",
      templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
      language: "AR",
      bodyParameters: ["أحمد", "العيادة", "د. كريم", "15 يناير 2027، 6:30 م"],
    });

    expect(result.providerMessageId).toBe("wamid.meta.123");
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0]!;
    expect(calledUrl).toBe("https://graph.facebook.com/v21.0/100200300/messages");
    const sentBody = JSON.parse(String(calledInit?.body)) as { to: string };
    expect(sentBody.to).toBe("201012345678");

    // 2. Transient 503 error
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 131016 } }), { status: 503 })
    );
    await expect(
      provider.sendTemplateMessage({
        reminderId: "rem-2",
        phoneNumberId: "100200300",
        toPhoneE164: "+201012345678",
        templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
        language: "EN",
        bodyParameters: ["A", "B", "C", "D"],
      })
    ).rejects.toMatchObject({
      name: TransientProviderError.name,
      failureCode: "META_131016",
      retryable: true,
    });

    // 3. Permanent 400 error
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 131026 } }), { status: 400 })
    );
    await expect(
      provider.sendTemplateMessage({
        reminderId: "rem-3",
        phoneNumberId: "100200300",
        toPhoneE164: "+201012345678",
        templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
        language: "EN",
        bodyParameters: ["A", "B", "C", "D"],
      })
    ).rejects.toMatchObject({
      name: PermanentProviderError.name,
      failureCode: "META_131026",
      retryable: false,
    });

    // 4. Timeout error
    const timeoutErr = new Error("Aborted");
    timeoutErr.name = "TimeoutError";
    fetchSpy.mockRejectedValueOnce(timeoutErr);
    await expect(
      provider.sendTemplateMessage({
        reminderId: "rem-4",
        phoneNumberId: "100200300",
        toPhoneE164: "+201012345678",
        templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
        language: "EN",
        bodyParameters: ["A", "B", "C", "D"],
      })
    ).rejects.toMatchObject({
      name: TransientProviderError.name,
      failureCode: "TIMEOUT",
    });
  });

  it("redacts WhatsApp PII and secrets in Pino structured logs", () => {
    const chunks: string[] = [];
    const destination = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(String(chunk));
        cb();
      },
    });

    const testLogger = pino(
      {
        redact: {
          paths: [
            "phoneE164",
            "from",
            "to",
            "wa_id",
            "replyText",
            "accessToken",
            "verifyToken",
            "appSecret",
          ],
          censor: "[Redacted]",
        },
      },
      destination
    );

    testLogger.info(
      {
        phoneE164: "+201012345678",
        from: "201012345678",
        to: "201012345678",
        wa_id: "201012345678",
        replyText: "Private patient reply",
        accessToken: "secret-token",
        verifyToken: "secret-verify",
        appSecret: "secret-app",
      },
      "redaction test"
    );

    const output = chunks.join("");
    expect(output).not.toContain("+201012345678");
    expect(output).not.toContain("Private patient reply");
    expect(output).not.toContain("secret-token");
    expect(output).not.toContain("secret-verify");
    expect(output).not.toContain("secret-app");
    expect(output).toContain("[Redacted]");
  });

  it("clamps RateLimitError retryAfterSeconds to at least 1 second (AC-8)", () => {
    const rounded = new RateLimitError("Too many requests", 12.2);
    expect(rounded.status).toBe(429);
    expect(rounded.code).toBe("RATE_LIMITED");
    expect(rounded.retryAfterSeconds).toBe(13);

    const clamped = new RateLimitError("Too many requests", 0);
    expect(clamped.retryAfterSeconds).toBe(1);
  });

  it("enforces Inngest production keys lazily while allowing empty keys in test (AC-1, AC-4)", () => {
    delete process.env.INNGEST_EVENT_KEY;
    delete process.env.INNGEST_SIGNING_KEY;
    vi.stubEnv("NODE_ENV", "test");
    resetServerEnvCache();

    expect(getInngestEnv()).toEqual({ eventKey: null, signingKey: null });

    vi.stubEnv("NODE_ENV", "production");
    resetServerEnvCache();
    expect(() => getInngestEnv()).toThrow(EnvError);

    process.env.INNGEST_EVENT_KEY = "evt-key";
    process.env.INNGEST_SIGNING_KEY = "sign-key";
    resetServerEnvCache();
    expect(getInngestEnv()).toEqual({
      eventKey: "evt-key",
      signingKey: "sign-key",
    });
  });

  it("classifies Meta 429, network failures, and invalid 200 payloads accurately (AC-3, AC-4)", async () => {
    process.env.WHATSAPP_PROVIDER_MODE = "meta";
    process.env.WHATSAPP_API_VERSION = "v21.0";
    process.env.WHATSAPP_ACCESS_TOKEN = "meta-test-token";
    resetServerEnvCache();

    const provider = new MetaWhatsAppProvider();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    // 429 rate limit -> TransientProviderError
    fetchSpy.mockResolvedValueOnce(new Response("rate limited", { status: 429 }));
    await expect(
      provider.sendTemplateMessage({
        reminderId: "rem-429",
        phoneNumberId: "100200300",
        toPhoneE164: "+201012345678",
        templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
        language: "EN",
        bodyParameters: ["A", "B", "C", "D"],
      })
    ).rejects.toMatchObject({
      name: TransientProviderError.name,
      failureCode: "HTTP_429",
      retryable: true,
    });

    // Network error -> TransientProviderError(NETWORK_ERROR)
    fetchSpy.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(
      provider.sendTemplateMessage({
        reminderId: "rem-net",
        phoneNumberId: "100200300",
        toPhoneE164: "+201012345678",
        templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
        language: "EN",
        bodyParameters: ["A", "B", "C", "D"],
      })
    ).rejects.toMatchObject({
      name: TransientProviderError.name,
      failureCode: "NETWORK_ERROR",
    });

    // 200 missing messages[0].id -> PermanentProviderError(INVALID_RESPONSE)
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ messages: [] }), { status: 200 })
    );
    await expect(
      provider.sendTemplateMessage({
        reminderId: "rem-invalid",
        phoneNumberId: "100200300",
        toPhoneE164: "+201012345678",
        templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
        language: "EN",
        bodyParameters: ["A", "B", "C", "D"],
      })
    ).rejects.toMatchObject({
      name: PermanentProviderError.name,
      failureCode: "INVALID_RESPONSE",
    });

    // Provider factory respects test overrides
    const mock = getDefaultMockWhatsAppProvider();
    setWhatsAppProviderOverride(mock);
    expect(getWhatsAppProvider()).toBe(mock);
    setWhatsAppProviderOverride(null);
  });
});
