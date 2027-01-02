import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { DEMO_IDS } from "../../../../../prisma/seed";
import { getAuth } from "@/server/auth/auth";
import { getSystemDb } from "@/server/db/prisma";
import { getAuthEnv, getPublicSiteUrl } from "@/server/lib/env";
import {
  AppError,
  ForbiddenError,
  RateLimitError,
  ValidationError,
} from "@/server/lib/errors";
import { logger } from "@/server/lib/logger";
import {
  assertDemoSandboxEnabled,
  DEMO_ROLE_MAP,
  demoEnterSchema,
  enforceDemoRateLimit,
  ensureFreshDemoClinic,
  extractClientIp,
  hashClientIpForRateLimit,
} from "@/server/services/demo.service";

export const dynamic = "force-dynamic";

/**
 * Verifies that browser `POST` requests to `/api/demo/enter` originate from
 * a trusted same-origin host to prevent cross-site login CSRF.
 */
function assertSameOrigin(request: Request): void {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    throw new ForbiddenError("Cross-origin demo entry is not permitted.");
  }

  const originHeader = request.headers.get("origin");
  if (!originHeader) {
    return;
  }

  let parsedOrigin: string;
  try {
    parsedOrigin = new URL(originHeader).origin;
  } catch {
    throw new ForbiddenError("Invalid request origin.");
  }

  const allowedOrigins = new Set<string>([
    new URL(request.url).origin,
    new URL(getPublicSiteUrl()).origin,
    ...getAuthEnv().trustedOrigins.map((origin) => {
      try {
        return new URL(origin).origin;
      } catch {
        return origin;
      }
    }),
  ]);

  if (!allowedOrigins.has(parsedOrigin)) {
    throw new ForbiddenError("Cross-origin demo entry is not permitted.");
  }
}

/**
 * Copies every `Set-Cookie` header from Better Auth's sign-in response onto
 * the outgoing NextResponse so signed `httpOnly` session cookies are preserved.
 */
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
 * `POST /api/demo/enter`
 *
 * Public one-click sandbox launcher:
 * - Enforces same-origin check and `DEMO_SANDBOX_ENABLED` (`404` when disabled).
 * - Enforces PostgreSQL-backed IP rate limit (15 requests / 60s).
 * - Automatically resets stale demo dates if today in `Africa/Cairo` has rolled over.
 * - Mints a real signed `httpOnly` Better Auth session cookie for the requested
 *   fictional persona (`OWNER` or `DESK`) bound strictly to `DEMO_IDS.clinic`.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const requestId = randomUUID();

  try {
    assertSameOrigin(request);
    const { password } = assertDemoSandboxEnabled();

    const ipHash = hashClientIpForRateLimit(extractClientIp(request));
    await enforceDemoRateLimit({
      key: `demo:enter:${ipHash}`,
      windowSeconds: 60,
      maxRequests: 15,
      message: "Too many demo launch attempts. Please wait a moment and try again.",
    });

    let rawBody: unknown = {};
    const contentLength = request.headers.get("content-length");
    if (contentLength !== "0") {
      try {
        const text = await request.text();
        if (text.trim().length > 0) {
          rawBody = JSON.parse(text);
        }
      } catch {
        throw new ValidationError("Request body must be valid JSON.");
      }
    }

    const parsed = demoEnterSchema.parse(rawBody);
    const persona = DEMO_ROLE_MAP[parsed.role];

    await ensureFreshDemoClinic();

    const signInResponse = await getAuth().api.signInEmail({
      body: {
        email: persona.email,
        password,
      },
      asResponse: true,
    });

    if (!signInResponse.ok) {
      logger.error(
        { requestId, role: parsed.role, status: signInResponse.status },
        "Failed to mint Better Auth session for demo sandbox entry"
      );
      return NextResponse.json(
        {
          error: {
            code: "DEMO_SESSION_FAILED",
            message: "Unable to start demo session. Please try again.",
            requestId,
          },
        },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }

    const systemDb = getSystemDb();
    const demoClinic = await systemDb.clinic.findUnique({
      where: { id: DEMO_IDS.clinic },
      select: { name: true },
    });

    await systemDb.auditLog.create({
      data: {
        clinicId: DEMO_IDS.clinic,
        actorUserId: persona.userId,
        actorSource: "MANUAL",
        action: "demo.entered",
        entityType: "Clinic",
        entityId: DEMO_IDS.clinic,
        metadata: {
          role: parsed.role,
          isDemo: true,
        },
      },
    });

    const response = NextResponse.json(
      {
        role: parsed.role,
        clinicName:
          demoClinic?.name ?? "Al-Noor Dental Clinic (Demo) · عيادة النور التجريبية",
        redirectTo: "/desk",
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );

    copySetCookieHeaders(signInResponse, response);
    return response;
  } catch (error) {
    if (error instanceof RateLimitError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            requestId,
          },
        },
        {
          status: error.status,
          headers: {
            "Retry-After": String(error.retryAfterSeconds),
            "Cache-Control": "no-store",
          },
        }
      );
    }

    if (error instanceof AppError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            requestId,
          },
        },
        { status: error.status, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (error instanceof ZodError) {
      const firstIssue = error.issues[0];
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: firstIssue?.message ?? "Invalid request input.",
            requestId,
          },
        },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }

    logger.error({ err: error, requestId }, "Unhandled error in POST /api/demo/enter");
    return NextResponse.json(
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred.",
          requestId,
        },
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
