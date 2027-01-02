import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEMO_IDS, seedDemoClinic } from "../../../../prisma/seed";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { POST as demoEnterPost } from "@/app/api/demo/enter/route";
import { POST as demoResetPost } from "@/app/api/demo/reset/route";
import { POST as demoSwitchRolePost } from "@/app/api/demo/switch-role/route";
import { getAuth } from "@/server/auth/auth";
import { resolveEffectivePermissions } from "@/server/auth/permissions";
import type { AuthContext } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { getDefaultMockWhatsAppProvider } from "@/server/integrations/whatsapp";
import { resetServerEnvCache } from "@/server/lib/env";
import { DemoActionRestrictedError, ValidationError } from "@/server/lib/errors";
import { CLINIC_TIMEZONE, getTodayCairoDateString } from "@/server/lib/time";
import { importAppointmentsCsv } from "@/server/services/appointment.service";
import {
  ensureFreshDemoClinic,
  hashClientIpForRateLimit,
  isDemoDataStale,
  resetDemoClinicData,
} from "@/server/services/demo.service";
import { manualResendAppointmentReminder } from "@/server/services/reminder.service";
import {
  updateClinicSettings,
  updateClinicStaff,
} from "@/server/services/workspace.service";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)(
  "Spec 0007 integration tests: interactive demo sandbox & isolation",
  () => {
    const systemDb = getSystemDb();
    let nonDemoClinicId: string;
    let nonDemoUserId: string;
    let nonDemoCookie: string;

    beforeAll(async () => {
      await seedDemoClinic(systemDb);

      // Provision a separate non-demo clinic and user to verify strict isolation.
      nonDemoClinicId = randomUUID();
      nonDemoUserId = randomUUID();
      const nonDemoEmail = `real.owner.${nonDemoClinicId.slice(0, 8)}@clinicflow.example`;
      const nonDemoPassword = "RealClinicPassword!2027";
      const { hashPassword } = await import("better-auth/crypto");
      const hashed = await hashPassword(nonDemoPassword);

      await systemDb.clinic.create({
        data: {
          id: nonDemoClinicId,
          name: "Real Clinic Isolation Test",
          slug: `real-clinic-${nonDemoClinicId.slice(0, 8)}`,
          isDemo: false,
        },
      });

      await systemDb.user.create({
        data: {
          id: nonDemoUserId,
          email: nonDemoEmail,
          emailVerified: true,
          displayName: "Real Clinic Owner",
          status: "ACTIVE",
        },
      });

      await systemDb.account.create({
        data: {
          id: randomUUID(),
          providerId: "credential",
          accountId: nonDemoUserId,
          userId: nonDemoUserId,
          password: hashed,
        },
      });

      await systemDb.clinicMembership.create({
        data: {
          clinicId: nonDemoClinicId,
          userId: nonDemoUserId,
          role: "OWNER",
          active: true,
        },
      });

      const signInRes = await getAuth().api.signInEmail({
        body: { email: nonDemoEmail, password: nonDemoPassword },
        asResponse: true,
      });
      const rawSetCookie = signInRes.headers.get("set-cookie") ?? "";
      nonDemoCookie = rawSetCookie.split(";")[0] ?? "";
    });

    beforeEach(async () => {
      // Clear demo rate limit keys between tests so each test starts clean.
      await systemDb.rateLimit.deleteMany({
        where: { key: { startsWith: "demo:" } },
      });
      delete process.env.DEMO_SANDBOX_ENABLED;
      delete process.env.WHATSAPP_PROVIDER_MODE;
      resetServerEnvCache();
    });

    afterAll(async () => {
      await systemDb.auditLog.deleteMany({ where: { clinicId: nonDemoClinicId } });
      await systemDb.session.deleteMany({ where: { userId: nonDemoUserId } });
      await systemDb.clinicMembership.deleteMany({
        where: { clinicId: nonDemoClinicId },
      });
      await systemDb.account.deleteMany({ where: { userId: nonDemoUserId } });
      await systemDb.user.deleteMany({ where: { id: nonDemoUserId } });
      await systemDb.clinic.deleteMany({ where: { id: nonDemoClinicId } });
      await systemDb.rateLimit.deleteMany({
        where: { key: { startsWith: "demo:" } },
      });
    });

    it("detects stale demo dates and auto-resets to Cairo today without touching real clinics (AC-6)", async () => {
      // Seed with a past anchor date so demo data becomes stale.
      await seedDemoClinic(systemDb, {
        anchorDateUtc: new Date("2025-05-01T10:00:00.000Z"),
        skipProductionCheck: true,
      });

      expect(await isDemoDataStale()).toBe(true);

      const didReset = await ensureFreshDemoClinic();
      expect(didReset).toBe(true);
      expect(await isDemoDataStale()).toBe(false);

      const anchor = await systemDb.appointment.findUniqueOrThrow({
        where: { id: DEMO_IDS.appointment1 },
        select: { startsAt: true },
      });
      expect(getTodayCairoDateString(anchor.startsAt, CLINIC_TIMEZONE)).toBe(
        getTodayCairoDateString(new Date(), CLINIC_TIMEZONE)
      );

      // Verify the separate non-demo clinic is completely untouched.
      const realClinic = await systemDb.clinic.findUnique({
        where: { id: nonDemoClinicId },
      });
      expect(realClinic?.isDemo).toBe(false);
    });

    it("mints a signed httpOnly demo session via POST /api/demo/enter and enforces rate limits and disabled 404 (AC-4)", async () => {
      // Cross-origin request is rejected with 403.
      const badOriginRes = await demoEnterPost(
        new Request("http://localhost:3000/api/demo/enter", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://evil.example",
            "x-forwarded-for": "203.0.113.10",
          },
          body: JSON.stringify({ role: "OWNER" }),
        })
      );
      expect(badOriginRes.status).toBe(403);

      // Valid entry mints httpOnly cookie and returns /desk redirect.
      const okRes = await demoEnterPost(
        new Request("http://localhost:3000/api/demo/enter", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-forwarded-for": "203.0.113.11",
          },
          body: JSON.stringify({ role: "OWNER" }),
        })
      );
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("cache-control")).toBe("no-store");
      const setCookie = okRes.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("clinicflow.session_token");
      expect(setCookie.toLowerCase()).toContain("httponly");

      const body = (await okRes.json()) as { role: string; redirectTo: string };
      expect(body.role).toBe("OWNER");
      expect(body.redirectTo).toBe("/desk");

      // Disabled sandbox returns 404.
      process.env.DEMO_SANDBOX_ENABLED = "false";
      resetServerEnvCache();
      const disabledRes = await demoEnterPost(
        new Request("http://localhost:3000/api/demo/enter", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-forwarded-for": "203.0.113.12",
          },
          body: JSON.stringify({ role: "OWNER" }),
        })
      );
      expect(disabledRes.status).toBe(404);

      // Re-enable and verify 15th call succeeds while 16th call in 60s returns 429 + Retry-After.
      delete process.env.DEMO_SANDBOX_ENABLED;
      resetServerEnvCache();
      const rateLimitIp = `203.0.113.${Math.floor(Math.random() * 100) + 100}`;
      const rateLimitKey = `demo:enter:${hashClientIpForRateLimit(rateLimitIp)}`;
      await systemDb.rateLimit.create({
        data: {
          id: rateLimitKey,
          key: rateLimitKey,
          count: 14,
          lastRequest: BigInt(Date.now()),
        },
      });

      const fifteenth = await demoEnterPost(
        new Request("http://localhost:3000/api/demo/enter", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-forwarded-for": rateLimitIp,
          },
          body: JSON.stringify({ role: "OWNER" }),
        })
      );
      expect(fifteenth.status).toBe(200);

      const throttled = await demoEnterPost(
        new Request("http://localhost:3000/api/demo/enter", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-forwarded-for": rateLimitIp,
          },
          body: JSON.stringify({ role: "OWNER" }),
        })
      );
      expect(throttled.status).toBe(429);
      expect(Number(throttled.headers.get("retry-after"))).toBeGreaterThan(0);
    });

    it("switches roles inside demo, enforces reset 5-min cooldown, and refuses real clinic users with 403 (AC-5, AC-6, AC-7)", async () => {
      // Real clinic user calling switch-role or reset gets 403.
      const realSwitchRes = await demoSwitchRolePost(
        new Request("http://localhost:3000/api/demo/switch-role", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: nonDemoCookie,
          },
          body: JSON.stringify({ role: "DESK", currentPath: "/settings" }),
        }),
        { params: Promise.resolve({}) }
      );
      expect(realSwitchRes.status).toBe(403);

      const realResetRes = await demoResetPost(
        new Request("http://localhost:3000/api/demo/reset", {
          method: "POST",
          headers: { cookie: nonDemoCookie },
        }),
        { params: Promise.resolve({}) }
      );
      expect(realResetRes.status).toBe(403);

      // Enter demo as OWNER, then switch to DESK from /settings -> redirects to /desk.
      const enterRes = await demoEnterPost(
        new Request("http://localhost:3000/api/demo/enter", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-forwarded-for": "203.0.113.55",
          },
          body: JSON.stringify({ role: "OWNER" }),
        })
      );
      const demoOwnerCookie =
        (enterRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

      const switchRes = await demoSwitchRolePost(
        new Request("http://localhost:3000/api/demo/switch-role", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: demoOwnerCookie,
            "x-forwarded-for": "203.0.113.55",
          },
          body: JSON.stringify({ role: "DESK", currentPath: "/settings" }),
        }),
        { params: Promise.resolve({}) }
      );
      expect(switchRes.status).toBe(200);
      const switchBody = (await switchRes.json()) as {
        role: string;
        redirectTo: string;
      };
      expect(switchBody.role).toBe("DESK");
      expect(switchBody.redirectTo).toBe("/desk");

      const demoDeskCookie =
        (switchRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

      // First demo reset succeeds (200); immediate second reset returns 429 + Retry-After.
      const reset1 = await demoResetPost(
        new Request("http://localhost:3000/api/demo/reset", {
          method: "POST",
          headers: { cookie: demoDeskCookie },
        }),
        { params: Promise.resolve({}) }
      );
      expect(reset1.status).toBe(200);

      const reset2 = await demoResetPost(
        new Request("http://localhost:3000/api/demo/reset", {
          method: "POST",
          headers: { cookie: demoDeskCookie },
        }),
        { params: Promise.resolve({}) }
      );
      expect(reset2.status).toBe(429);
      expect(Number(reset2.headers.get("retry-after"))).toBeGreaterThan(0);
    });

    it("enforces demo write guardrails and forces MockWhatsAppProvider on manual resend even in meta mode (AC-7)", async () => {
      await resetDemoClinicData({ actorSource: "JOB" });

      const demoClinic = await systemDb.clinic.findUniqueOrThrow({
        where: { id: DEMO_IDS.clinic },
      });

      const demoOwnerCtx: AuthContext = {
        clinicId: DEMO_IDS.clinic,
        userId: DEMO_IDS.ownerUser,
        role: "OWNER",
        sessionId: randomUUID(),
        membershipId: DEMO_IDS.ownerMembership,
        effectivePermissions: resolveEffectivePermissions("OWNER", []),
        user: {
          id: DEMO_IDS.ownerUser,
          email: "owner.demo@clinicflow.example",
          displayName: "Dr. Karim Mansour (Demo)",
          image: null,
        },
        activeClinic: {
          id: demoClinic.id,
          name: demoClinic.name,
          slug: demoClinic.slug,
          defaultLocale: demoClinic.defaultLocale,
          timezone: demoClinic.timezone,
          defaultCurrency: demoClinic.defaultCurrency,
          reminderSendHour: demoClinic.reminderSendHour,
          allowNegativeStock: demoClinic.allowNegativeStock,
          defaultLowStockThreshold: demoClinic.defaultLowStockThreshold,
          isDemo: true,
        },
        availableClinics: [],
      };

      // 1. Deactivating or altering role on canonical demo desk user is blocked with 403 DEMO_ACTION_RESTRICTED.
      await expect(
        updateClinicStaff(demoOwnerCtx, DEMO_IDS.deskMembership, { active: false })
      ).rejects.toBeInstanceOf(DemoActionRestrictedError);
      await expect(
        updateClinicStaff(demoOwnerCtx, DEMO_IDS.deskMembership, { role: "OWNER" })
      ).rejects.toBeInstanceOf(DemoActionRestrictedError);

      // 1b. Changing demo account password via /api/auth/change-password returns 403 DEMO_ACTION_RESTRICTED.
      const enterRes = await demoEnterPost(
        new Request("http://localhost:3000/api/demo/enter", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-forwarded-for": "203.0.113.88",
          },
          body: JSON.stringify({ role: "OWNER" }),
        })
      );
      const demoCookie = (enterRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      const changePwRes = await authPost(
        new Request("http://localhost:3000/api/auth/change-password", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: demoCookie,
          },
          body: JSON.stringify({
            currentPassword: "ClinicFlowDemo!2026",
            newPassword: "NewHackedPassword!2027",
          }),
        })
      );
      expect(changePwRes.status).toBe(403);
      const changePwBody = (await changePwRes.json()) as {
        error: { code: string };
      };
      expect(changePwBody.error.code).toBe("DEMO_ACTION_RESTRICTED");

      // 2. Renaming demo clinic is blocked with 403 DEMO_ACTION_RESTRICTED.
      await expect(
        updateClinicSettings(demoOwnerCtx, { name: "Hacked Clinic Name" })
      ).rejects.toBeInstanceOf(DemoActionRestrictedError);

      // 3. CSV import > 50 rows in demo clinic is rejected with 422 ValidationError.
      const rows = ["patient_name,patient_phone,date,time"];
      for (let i = 1; i <= 51; i += 1) {
        rows.push(`Patient ${i},0100000${String(1000 + i)},2027-06-01,10:00`);
      }
      await expect(
        importAppointmentsCsv(
          demoOwnerCtx,
          { mode: "preview", csvText: rows.join("\n") },
          "req-demo-csv"
        )
      ).rejects.toBeInstanceOf(ValidationError);

      // 4. Manual resend in demo clinic uses MockWhatsAppProvider even when WHATSAPP_PROVIDER_MODE=meta.
      process.env.WHATSAPP_PROVIDER_MODE = "meta";
      process.env.WHATSAPP_ACCESS_TOKEN = "meta-live-token-should-not-be-called";
      resetServerEnvCache();

      const mockProvider = getDefaultMockWhatsAppProvider();
      const beforeCount = mockProvider.getSentCalls().length;

      const resendResult = await manualResendAppointmentReminder(
        demoOwnerCtx,
        DEMO_IDS.appointment6
      );
      expect(resendResult.status).toBe("SENT");
      expect(resendResult.reminder.providerMessageId).toMatch(/^wamid\.mock\./);
      expect(mockProvider.getSentCalls().length).toBe(beforeCount + 1);
    });
  }
);
