import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as authGet, POST as authPost } from "@/app/api/auth/[...all]/route";
import { GET as workspaceContextGet } from "@/app/api/workspace/context/route";
import { PATCH as workspaceSettingsPatch } from "@/app/api/workspace/settings/route";
import {
  GET as workspaceStaffGet,
  POST as workspaceStaffPost,
} from "@/app/api/workspace/staff/route";
import { PATCH as workspaceStaffPatch } from "@/app/api/workspace/staff/[membershipId]/route";
import { POST as workspaceSwitchPost } from "@/app/api/workspace/switch/route";
import { resetAuthCache } from "@/server/auth/auth";
import { resetServerEnvCache } from "@/server/lib/env";
import { provisionClinic } from "../../../../scripts/provision-clinic";

const BASE_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

/**
 * Extracts `name=value` cookie pairs from a Fetch Response's `set-cookie` headers
 * so subsequent Route Handler calls send realistic session cookies.
 */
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

async function signInViaHandler(options: {
  email: string;
  password: string;
  ip?: string;
}): Promise<{ response: Response; cookie: string }> {
  const request = new Request(`${BASE_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: BASE_URL,
      "x-forwarded-for":
        options.ip ?? `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
    },
    body: JSON.stringify({
      email: options.email,
      password: options.password,
    }),
  });

  const response = await authPost(request);
  return {
    response,
    cookie: extractCookieHeader(response),
  };
}

describe("Authentication and clinic workspace integration (Spec 0004)", () => {
  const prisma = new PrismaClient();
  const createdClinicIds: string[] = [];
  const createdUserIds: string[] = [];
  const rateLimitIp = `203.0.113.${Math.floor(Math.random() * 200) + 10}`;

  const suffix = randomUUID().slice(0, 8);
  const clinicAEmail = `owner.a.${suffix}@clinicflow.test`;
  const clinicBEmail = `owner.b.${suffix}@clinicflow.test`;
  const ownerPassword = "OwnerStrongPassword!2026";

  let clinicAId = "";
  let clinicBId = "";
  let clinicAOwnerUserId = "";
  let clinicAOwnerMembershipId = "";
  let clinicBOwnerMembershipId = "";

  beforeAll(async () => {
    if (!process.env.BETTER_AUTH_SECRET) {
      process.env.BETTER_AUTH_SECRET = "test-secret-key-for-clinicflow-auth-32chars!";
    }
    if (!process.env.BETTER_AUTH_URL) {
      process.env.BETTER_AUTH_URL = BASE_URL;
    }
    resetServerEnvCache();
    resetAuthCache();

    // Provision Clinic A and Clinic B atomically via the concierge CLI helper (AC-8).
    const clinicA = await provisionClinic(prisma, {
      clinicName: `Clinic A ${suffix}`,
      clinicSlug: `clinic-a-${suffix}`,
      ownerEmail: clinicAEmail,
      ownerName: "Dr. Owner A",
      ownerPassword,
      defaultLocale: "AR",
    });
    clinicAId = clinicA.clinicId;
    clinicAOwnerUserId = clinicA.ownerUserId;
    clinicAOwnerMembershipId = clinicA.membershipId;
    createdClinicIds.push(clinicAId);
    createdUserIds.push(clinicAOwnerUserId);

    const clinicB = await provisionClinic(prisma, {
      clinicName: `Clinic B ${suffix}`,
      clinicSlug: `clinic-b-${suffix}`,
      ownerEmail: clinicBEmail,
      ownerName: "Dr. Owner B",
      ownerPassword,
      defaultLocale: "EN",
    });
    clinicBId = clinicB.clinicId;
    clinicBOwnerMembershipId = clinicB.membershipId;
    createdClinicIds.push(clinicBId);
    createdUserIds.push(clinicB.ownerUserId);
  });

  afterAll(async () => {
    // Clean up test rate limits and tenant data in FK-safe order.
    await prisma.rateLimit.deleteMany({
      where: { key: { contains: rateLimitIp } },
    });

    for (const clinicId of createdClinicIds) {
      await prisma.auditLog.deleteMany({ where: { clinicId } });
      await prisma.clinicMembership.deleteMany({ where: { clinicId } });
    }

    if (createdUserIds.length > 0) {
      await prisma.session.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.account.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }

    if (createdClinicIds.length > 0) {
      await prisma.clinic.deleteMany({
        where: { id: { in: createdClinicIds } },
      });
    }

    await prisma.$disconnect();
  });

  it("exposes GET /api/auth/ok and permanently rejects public self-signup (AC-1)", async () => {
    const okResponse = await authGet(new Request(`${BASE_URL}/api/auth/ok`));
    expect(okResponse.status).toBe(200);

    const signUpResponse = await authPost(
      new Request(`${BASE_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE_URL,
          "x-forwarded-for": "198.51.100.5",
        },
        body: JSON.stringify({
          email: `outsider.${suffix}@clinicflow.test`,
          password: "OutsiderPassword!2026",
          name: "Outsider",
        }),
      })
    );

    expect([400, 403, 404]).toContain(signUpResponse.status);
  });

  it("signs in provisioned Owner, resolves workspace context, and signs out cleanly (AC-2, AC-3, AC-8)", async () => {
    // Unauthenticated call returns 401.
    const unauthRes = await workspaceContextGet(
      new Request(`${BASE_URL}/api/workspace/context`)
    );
    expect(unauthRes.status).toBe(401);

    const { response: signInRes, cookie } = await signInViaHandler({
      email: clinicAEmail,
      password: ownerPassword,
    });
    expect(signInRes.status).toBe(200);
    expect(cookie).toContain("clinicflow.session_token=");

    const ctxRes = await workspaceContextGet(
      new Request(`${BASE_URL}/api/workspace/context`, {
        headers: { cookie },
      })
    );
    expect(ctxRes.status).toBe(200);
    const ctxBody = (await ctxRes.json()) as {
      activeClinic: { id: string };
      membership: { role: string; effectivePermissions: string[] };
    };
    expect(ctxBody.activeClinic.id).toBe(clinicAId);
    expect(ctxBody.membership.role).toBe("OWNER");
    expect(ctxBody.membership.effectivePermissions).toContain("staff.manage");

    // Sign out clears session so subsequent requests fail with 401.
    const signOutRes = await authPost(
      new Request(`${BASE_URL}/api/auth/sign-out`, {
        method: "POST",
        headers: {
          cookie,
          origin: BASE_URL,
          "x-forwarded-for": "198.51.100.6",
        },
      })
    );
    expect(signOutRes.status).toBe(200);

    const afterSignOut = await workspaceContextGet(
      new Request(`${BASE_URL}/api/workspace/context`, {
        headers: { cookie },
      })
    );
    expect(afterSignOut.status).toBe(401);

    // Verify sign-in and sign-out audit logs were written with zero secrets.
    const authLogs = await prisma.auditLog.findMany({
      where: {
        clinicId: clinicAId,
        action: { in: ["auth.sign_in", "auth.sign_out"] },
      },
    });
    expect(authLogs.some((log) => log.action === "auth.sign_in")).toBe(true);
    expect(authLogs.some((log) => log.action === "auth.sign_out")).toBe(true);
  });

  it("enforces role permissions, cross-clinic isolation, staff governance, and immediate deactivation (AC-4, AC-5, AC-6, AC-7)", async () => {
    const { cookie: ownerCookie } = await signInViaHandler({
      email: clinicAEmail,
      password: ownerPassword,
    });

    // Cross-clinic switch to Clinic B must fail with 403.
    const crossSwitchRes = await workspaceSwitchPost(
      new Request(`${BASE_URL}/api/workspace/switch`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerCookie,
        },
        body: JSON.stringify({ clinicId: clinicBId }),
      })
    );
    expect(crossSwitchRes.status).toBe(403);

    // Cross-clinic staff mutation on Clinic B membership must fail with 404.
    const crossPatchRes = await workspaceStaffPatch(
      new Request(`${BASE_URL}/api/workspace/staff/${clinicBOwnerMembershipId}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: ownerCookie,
        },
        body: JSON.stringify({ active: false }),
      }),
      { params: Promise.resolve({ membershipId: clinicBOwnerMembershipId }) }
    );
    expect(crossPatchRes.status).toBe(404);

    // Owner cannot deactivate themselves or demote the last active OWNER (409).
    const selfDeactivateRes = await workspaceStaffPatch(
      new Request(`${BASE_URL}/api/workspace/staff/${clinicAOwnerMembershipId}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: ownerCookie,
        },
        body: JSON.stringify({ active: false }),
      }),
      { params: Promise.resolve({ membershipId: clinicAOwnerMembershipId }) }
    );
    expect(selfDeactivateRes.status).toBe(409);

    const lastOwnerDemoteRes = await workspaceStaffPatch(
      new Request(`${BASE_URL}/api/workspace/staff/${clinicAOwnerMembershipId}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: ownerCookie,
        },
        body: JSON.stringify({ role: "DESK" }),
      }),
      { params: Promise.resolve({ membershipId: clinicAOwnerMembershipId }) }
    );
    expect(lastOwnerDemoteRes.status).toBe(409);

    // Owner creates a new DESK staff member and receives a one-time generatedPassword.
    const deskEmail = `desk.a.${suffix}@clinicflow.test`;
    const createDeskRes = await workspaceStaffPost(
      new Request(`${BASE_URL}/api/workspace/staff`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          email: deskEmail,
          displayName: "Desk Staff A",
          role: "DESK",
        }),
      })
    );
    expect(createDeskRes.status).toBe(201);
    const createdDesk = (await createDeskRes.json()) as {
      membership: { membershipId: string; userId: string; role: string };
      generatedPassword?: string;
    };
    expect(createdDesk.membership.role).toBe("DESK");
    expect(createdDesk.generatedPassword).toBeTruthy();
    createdUserIds.push(createdDesk.membership.userId);

    // Desk user signs in with the one-time generated password.
    const { response: deskSignInRes, cookie: deskCookie } = await signInViaHandler({
      email: deskEmail,
      password: createdDesk.generatedPassword as string,
    });
    expect(deskSignInRes.status).toBe(200);

    // Desk user is refused (403) from staff listing, staff creation, and clinic settings.
    const deskStaffListRes = await workspaceStaffGet(
      new Request(`${BASE_URL}/api/workspace/staff`, {
        headers: { cookie: deskCookie },
      })
    );
    expect(deskStaffListRes.status).toBe(403);

    const deskSettingsRes = await workspaceSettingsPatch(
      new Request(`${BASE_URL}/api/workspace/settings`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: deskCookie,
        },
        body: JSON.stringify({ reminderSendHour: 19 }),
      })
    );
    expect(deskSettingsRes.status).toBe(403);

    // Owner updates clinic settings successfully.
    const ownerSettingsRes = await workspaceSettingsPatch(
      new Request(`${BASE_URL}/api/workspace/settings`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: ownerCookie,
        },
        body: JSON.stringify({ reminderSendHour: 19 }),
      })
    );
    expect(ownerSettingsRes.status).toBe(200);

    // Owner deactivates Desk member -> Desk's existing session is immediately revoked!
    const deactivateDeskRes = await workspaceStaffPatch(
      new Request(
        `${BASE_URL}/api/workspace/staff/${createdDesk.membership.membershipId}`,
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            cookie: ownerCookie,
          },
          body: JSON.stringify({ active: false }),
        }
      ),
      {
        params: Promise.resolve({
          membershipId: createdDesk.membership.membershipId,
        }),
      }
    );
    expect(deactivateDeskRes.status).toBe(200);

    const deskAfterDeactivation = await workspaceContextGet(
      new Request(`${BASE_URL}/api/workspace/context`, {
        headers: { cookie: deskCookie },
      })
    );
    expect([401, 403]).toContain(deskAfterDeactivation.status);

    // Verify audit logs contain staff and settings events without leaking passwords.
    const governanceLogs = await prisma.auditLog.findMany({
      where: { clinicId: clinicAId },
    });
    const actions = new Set(governanceLogs.map((l) => l.action));
    expect(actions.has("staff.created")).toBe(true);
    expect(actions.has("staff.deactivated")).toBe(true);
    expect(actions.has("clinic.settings_updated")).toBe(true);
    for (const log of governanceLogs) {
      const serialized = JSON.stringify(log.metadata);
      expect(serialized).not.toContain(createdDesk.generatedPassword as string);
      expect(serialized).not.toContain(ownerPassword);
    }
  });

  it("returns generic 401 without enumeration and enforces database rate limiting (AC-2, AC-7)", async () => {
    // Unknown email vs wrong password return the same 401 status.
    const { response: unknownRes } = await signInViaHandler({
      email: `unknown.${suffix}@clinicflow.test`,
      password: "WrongPassword!2026",
      ip: rateLimitIp,
    });
    expect(unknownRes.status).toBe(401);

    // Send 4 more rapid attempts from the same IP (total 5 allowed), then 6th triggers 429.
    for (let i = 0; i < 4; i += 1) {
      const { response: attempt } = await signInViaHandler({
        email: clinicAEmail,
        password: "WrongPassword!2026",
        ip: rateLimitIp,
      });
      expect(attempt.status).toBe(401);
    }

    const { response: sixthAttempt } = await signInViaHandler({
      email: clinicAEmail,
      password: "WrongPassword!2026",
      ip: rateLimitIp,
    });
    expect(sixthAttempt.status).toBe(429);
  });

  it("blocks DISABLED users at sign-in and immediately revokes active sessions on disablement (AC-2, AC-3)", async () => {
    const { cookie: ownerCookie } = await signInViaHandler({
      email: clinicAEmail,
      password: ownerPassword,
    });

    const tempEmail = `disabled.staff.${suffix}@clinicflow.test`;
    const tempPassword = "TempStaffPassword!2026";
    const createRes = await workspaceStaffPost(
      new Request(`${BASE_URL}/api/workspace/staff`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerCookie,
        },
        body: JSON.stringify({
          email: tempEmail,
          displayName: "Soon Disabled Staff",
          role: "DESK",
          initialPassword: tempPassword,
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      membership: { userId: string; membershipId: string };
    };
    createdUserIds.push(created.membership.userId);

    const { response: signInRes, cookie: staffCookie } = await signInViaHandler({
      email: tempEmail,
      password: tempPassword,
    });
    expect(signInRes.status).toBe(200);

    // Disable user account in DB -> existing session must fail immediately on next request.
    await prisma.user.update({
      where: { id: created.membership.userId },
      data: { status: "DISABLED" },
    });

    const afterDisableRes = await workspaceContextGet(
      new Request(`${BASE_URL}/api/workspace/context`, {
        headers: { cookie: staffCookie },
      })
    );
    expect(afterDisableRes.status).toBe(401);

    // Disabled user attempting fresh sign-in gets generic 401 without enumeration.
    const disabledSignIn = await signInViaHandler({
      email: tempEmail,
      password: tempPassword,
    });
    expect(disabledSignIn.response.status).toBe(401);
  });

  it("supports multi-clinic workspace switching, cursor pagination, duplicate conflict, and OPERATOR role guard (AC-4, AC-5, AC-6, AC-7)", async () => {
    const { cookie: ownerBCookie } = await signInViaHandler({
      email: clinicBEmail,
      password: ownerPassword,
    });

    // Attach existing Clinic A owner to Clinic B as DESK.
    const attachRes = await workspaceStaffPost(
      new Request(`${BASE_URL}/api/workspace/staff`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerBCookie,
        },
        body: JSON.stringify({
          email: clinicAEmail,
          displayName: "Dr. Owner A",
          role: "DESK",
          permissions: ["materials.price.read"],
        }),
      })
    );
    expect(attachRes.status).toBe(201);
    const attached = (await attachRes.json()) as {
      membership: { membershipId: string; effectivePermissions: string[] };
      generatedPassword?: string;
    };
    expect(attached.generatedPassword).toBeUndefined();
    expect(attached.membership.effectivePermissions).toContain("materials.price.read");

    // Duplicate attachment in same clinic returns 409.
    const duplicateRes = await workspaceStaffPost(
      new Request(`${BASE_URL}/api/workspace/staff`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerBCookie,
        },
        body: JSON.stringify({
          email: clinicAEmail,
          displayName: "Dr. Owner A",
          role: "DESK",
        }),
      })
    );
    expect(duplicateRes.status).toBe(409);

    // Non-OPERATOR owner cannot assign OPERATOR role (403).
    const operatorRoleRes = await workspaceStaffPost(
      new Request(`${BASE_URL}/api/workspace/staff`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerBCookie,
        },
        body: JSON.stringify({
          email: `op.${suffix}@clinicflow.test`,
          displayName: "Not Allowed Operator",
          role: "OPERATOR",
        }),
      })
    );
    expect(operatorRoleRes.status).toBe(403);

    // Cursor pagination on Clinic B staff (at least 2 members now: Owner B + Owner A).
    const page1Res = await workspaceStaffGet(
      new Request(`${BASE_URL}/api/workspace/staff?limit=1&includeInactive=true`, {
        headers: { cookie: ownerBCookie },
      })
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ membershipId: string }>;
      nextCursor: string | null;
    };
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBeTruthy();

    const page2Res = await workspaceStaffGet(
      new Request(
        `${BASE_URL}/api/workspace/staff?limit=1&includeInactive=true&cursor=${page1.nextCursor}`,
        { headers: { cookie: ownerBCookie } }
      )
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      items: Array<{ membershipId: string }>;
    };
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.membershipId).not.toBe(page1.items[0]?.membershipId);

    // Clinic A owner signs in and switches to Clinic B -> succeeds and logs workspace.switched.
    const { cookie: ownerACookie } = await signInViaHandler({
      email: clinicAEmail,
      password: ownerPassword,
    });
    const switchRes = await workspaceSwitchPost(
      new Request(`${BASE_URL}/api/workspace/switch`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({ clinicId: clinicBId }),
      })
    );
    expect(switchRes.status).toBe(200);
    const switched = (await switchRes.json()) as {
      activeClinic: { id: string };
      membership: { role: string; effectivePermissions: string[] };
    };
    expect(switched.activeClinic.id).toBe(clinicBId);
    expect(switched.membership.role).toBe("DESK");
    expect(switched.membership.effectivePermissions).toContain("materials.price.read");

    const switchLogs = await prisma.auditLog.findMany({
      where: { clinicId: clinicBId, action: "workspace.switched" },
    });
    expect(switchLogs.length).toBeGreaterThanOrEqual(1);
  });
});
