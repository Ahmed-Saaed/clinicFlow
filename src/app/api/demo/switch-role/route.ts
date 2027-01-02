import { NextResponse } from "next/server";
import { DEMO_IDS } from "../../../../../prisma/seed";
import { getAuth } from "@/server/auth/auth";
import { withApiAuth } from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { ForbiddenError, ValidationError } from "@/server/lib/errors";
import {
  assertDemoSandboxEnabled,
  DEMO_ROLE_MAP,
  demoSwitchRoleSchema,
  enforceDemoRateLimit,
  extractClientIp,
  hashClientIpForRateLimit,
  isCanonicalDemoUser,
  resolveDemoPostSwitchPath,
} from "@/server/services/demo.service";

export const dynamic = "force-dynamic";

function copySetCookieHeaders(from: Response, to: NextResponse): void {
  const setCookies =
    typeof from.headers.getSetCookie === "function" ? from.headers.getSetCookie() : [];

  if (setCookies.length > 0) {
    for (const cookie of setCookies) {
      to.headers.append("set-cookie", cookie);
    }
    return;
  }

  const fallbackCookie = from.headers.get("set-cookie");
  if (fallbackCookie) {
    to.headers.append("set-cookie", fallbackCookie);
  }
}

/**
 * `POST /api/demo/switch-role`
 *
 * Switches an active fictional sandbox session between `OWNER` and `DESK`.
 * Refuses any non-demo clinic or non-canonical demo user with `403 Forbidden`.
 */
export const POST = withApiAuth({}, async ({ request, ctx }) => {
  const { password } = assertDemoSandboxEnabled();

  if (
    !ctx.activeClinic.isDemo ||
    ctx.clinicId !== DEMO_IDS.clinic ||
    !isCanonicalDemoUser(ctx.userId)
  ) {
    throw new ForbiddenError(
      "Role switching is only available inside the interactive demo sandbox."
    );
  }

  const ipHash = hashClientIpForRateLimit(extractClientIp(request));
  await enforceDemoRateLimit({
    key: `demo:switch:${ipHash}`,
    windowSeconds: 60,
    maxRequests: 30,
    message: "Too many role switches. Please wait a moment and try again.",
  });

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    throw new ValidationError("Request body must be valid JSON.");
  }

  const parsed = demoSwitchRoleSchema.parse(rawBody);
  const targetPersona = DEMO_ROLE_MAP[parsed.role];
  const redirectTo = resolveDemoPostSwitchPath(parsed.role, parsed.currentPath);

  const signInResponse = await getAuth().api.signInEmail({
    body: {
      email: targetPersona.email,
      password,
    },
    asResponse: true,
  });

  if (!signInResponse.ok) {
    throw new ForbiddenError("Unable to switch demo persona right now.");
  }

  const systemDb = getSystemDb();

  // Revoke the previous demo session so rotated tokens do not linger.
  await systemDb.session.deleteMany({
    where: { id: ctx.sessionId },
  });

  await systemDb.auditLog.create({
    data: {
      clinicId: DEMO_IDS.clinic,
      actorUserId: targetPersona.userId,
      actorSource: "MANUAL",
      action: "demo.role_switched",
      entityType: "Clinic",
      entityId: DEMO_IDS.clinic,
      metadata: {
        fromRole: ctx.role,
        toRole: parsed.role,
        isDemo: true,
      },
    },
  });

  const response = NextResponse.json(
    {
      role: parsed.role,
      redirectTo,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );

  copySetCookieHeaders(signInResponse, response);
  return response;
});
