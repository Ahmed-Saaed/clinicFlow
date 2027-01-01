import { headers as nextHeaders } from "next/headers";
import type { Locale } from "@prisma/client";
import { ZodError } from "zod";
import { getAuth } from "@/server/auth/auth";
import {
  hasPermission,
  resolveEffectivePermissions,
  type Permission,
} from "@/server/auth/permissions";
import { getSystemDb } from "@/server/db/prisma";
import type { ClinicRole, TenantContext } from "@/server/db/tenant";
import {
  AppError,
  ForbiddenError,
  RateLimitError,
  UnauthorizedError,
} from "@/server/lib/errors";
import { getOrCreateRequestId, jsonErrorResponse } from "@/server/lib/http";
import { createRequestLogger } from "@/server/lib/logger";

/**
 * Summary of an active clinic membership available to the signed-in user
 * (used to populate the workspace switcher).
 */
export interface AvailableClinicSummary {
  id: string;
  name: string;
  slug: string;
  role: ClinicRole;
  isDemo: boolean;
}

/**
 * Active clinic details attached to the verified server-side `AuthContext`.
 */
export interface ActiveClinicDetails {
  id: string;
  name: string;
  slug: string;
  defaultLocale: Locale;
  timezone: string;
  defaultCurrency: string;
  reminderSendHour: number;
  allowNegativeStock: boolean;
  defaultLowStockThreshold: number;
  isDemo: boolean;
}

/**
 * Verified server-side authentication and clinic tenant context.
 *
 * Extends `TenantContext` so any handler can pass `ctx` straight into
 * `getTenantDb(ctx)`. Every field is derived from PostgreSQL session and
 * membership rows, never from client input.
 */
export interface AuthContext extends TenantContext {
  sessionId: string;
  membershipId: string;
  effectivePermissions: ReadonlySet<Permission>;
  user: {
    id: string;
    email: string;
    displayName: string;
    image: string | null;
  };
  activeClinic: ActiveClinicDetails;
  availableClinics: AvailableClinicSummary[];
}

/**
 * Extracts request headers either from an explicit `Request` (Route Handlers)
 * or from Next.js `headers()` (Server Components and layouts).
 */
async function resolveRequestHeaders(request?: Request): Promise<Headers> {
  if (request) {
    return request.headers;
  }
  const incoming = await nextHeaders();
  return new Headers(incoming);
}

/**
 * Resolves the verified `AuthContext` from PostgreSQL or throws
 * `UnauthorizedError` (401) / `ForbiddenError` (403).
 */
async function resolveAuthContextOrThrow(request?: Request): Promise<AuthContext> {
  const requestHeaders = await resolveRequestHeaders(request);
  const auth = getAuth();
  const sessionResult = await auth.api.getSession({
    headers: requestHeaders,
  });

  if (!sessionResult?.session || !sessionResult.user) {
    throw new UnauthorizedError("Authentication required.");
  }

  const db = getSystemDb();
  const user = await db.user.findUnique({
    where: { id: sessionResult.user.id },
    select: {
      id: true,
      email: true,
      displayName: true,
      image: true,
      status: true,
      memberships: {
        where: { active: true },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          clinicId: true,
          role: true,
          permissions: true,
          clinic: {
            select: {
              id: true,
              name: true,
              slug: true,
              defaultLocale: true,
              timezone: true,
              defaultCurrency: true,
              reminderSendHour: true,
              allowNegativeStock: true,
              defaultLowStockThreshold: true,
              isDemo: true,
            },
          },
        },
      },
    },
  });

  if (!user || user.status !== "ACTIVE") {
    throw new UnauthorizedError("Your account is inactive or no longer valid.");
  }

  if (user.memberships.length === 0) {
    throw new ForbiddenError(
      "No active clinic workspace membership is assigned to this account."
    );
  }

  const sessionRecord = sessionResult.session as typeof sessionResult.session & {
    activeClinicId?: string | null;
  };

  // Pick the session's activeClinicId if it matches an active membership;
  // otherwise fall back to the user's earliest active membership and persist it.
  let activeMembership = sessionRecord.activeClinicId
    ? user.memberships.find((m) => m.clinicId === sessionRecord.activeClinicId)
    : undefined;

  if (!activeMembership) {
    activeMembership = user.memberships[0];
    if (!activeMembership) {
      throw new ForbiddenError(
        "No active clinic workspace membership is assigned to this account."
      );
    }

    await db.session.update({
      where: { id: sessionResult.session.id },
      data: { activeClinicId: activeMembership.clinicId },
    });
  }

  const effectivePermissions = resolveEffectivePermissions(
    activeMembership.role,
    activeMembership.permissions
  );

  return {
    clinicId: activeMembership.clinicId,
    userId: user.id,
    role: activeMembership.role,
    sessionId: sessionResult.session.id,
    membershipId: activeMembership.id,
    effectivePermissions,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      image: user.image,
    },
    activeClinic: activeMembership.clinic,
    availableClinics: user.memberships.map((membership) => ({
      id: membership.clinic.id,
      name: membership.clinic.name,
      slug: membership.clinic.slug,
      role: membership.role,
      isDemo: membership.clinic.isDemo,
    })),
  };
}

/**
 * Returns the verified `AuthContext` for the current request, or `null` if
 * unauthenticated, disabled, or lacking any active clinic membership.
 *
 * Used in Server Components and layouts that redirect unauthenticated visitors
 * to `/[locale]/sign-in`.
 */
export async function getOptionalAuthContext(
  request?: Request
): Promise<AuthContext | null> {
  try {
    return await resolveAuthContextOrThrow(request);
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return null;
    }
    throw error;
  }
}

/**
 * Returns the verified `AuthContext` or throws `UnauthorizedError` (401) or
 * `ForbiddenError` (403).
 */
export async function requireAuth(request?: Request): Promise<AuthContext> {
  return resolveAuthContextOrThrow(request);
}

/**
 * Asserts that `ctx` has the required canonical permission; throws `ForbiddenError` (403) otherwise.
 */
export function requirePermission(ctx: AuthContext, permission: Permission): void {
  if (!hasPermission(ctx, permission)) {
    throw new ForbiddenError(`Missing required permission: ${permission}.`);
  }
}

/**
 * Asserts that `ctx.role` is one of the allowed clinic roles; throws `ForbiddenError` (403) otherwise.
 */
export function requireRole(ctx: AuthContext, roles: readonly ClinicRole[]): void {
  if (!roles.includes(ctx.role)) {
    throw new ForbiddenError("Your clinic role does not permit this action.");
  }
}

export interface ApiAuthOptions {
  permission?: Permission;
  permissions?: readonly Permission[];
  roles?: readonly ClinicRole[];
}

export interface AuthenticatedRouteContext<
  TParams extends Record<string, string> = Record<string, string>,
> {
  request: Request;
  ctx: AuthContext;
  requestId: string;
  params: TParams;
}

type RouteSegmentContext<TParams> = {
  params: Promise<TParams>;
};

/**
 * Wraps a Next.js App Router Route Handler with server-side authentication,
 * role and permission enforcement, request ID propagation, and safe standardized
 * `{ error: { code, message, requestId } }` error responses.
 */
export function withApiAuth<
  TParams extends Record<string, string> = Record<string, string>,
>(
  options: ApiAuthOptions,
  handler: (context: AuthenticatedRouteContext<TParams>) => Promise<Response>
): (
  request: Request,
  segmentContext?: RouteSegmentContext<TParams>
) => Promise<Response> {
  return async (
    request: Request,
    segmentContext?: RouteSegmentContext<TParams>
  ): Promise<Response> => {
    const requestId = getOrCreateRequestId(request);
    const reqLogger = createRequestLogger(requestId);

    let clinicId: string | undefined;
    let userId: string | undefined;

    try {
      const ctx = await requireAuth(request);
      clinicId = ctx.clinicId;
      userId = ctx.userId;

      if (options.roles && options.roles.length > 0) {
        requireRole(ctx, options.roles);
      }

      if (options.permission) {
        requirePermission(ctx, options.permission);
      }

      if (options.permissions) {
        for (const permission of options.permissions) {
          requirePermission(ctx, permission);
        }
      }

      const params = segmentContext?.params
        ? await segmentContext.params
        : ({} as TParams);

      return await handler({
        request,
        ctx,
        requestId,
        params,
      });
    } catch (error) {
      if (error instanceof AppError) {
        const headers =
          error instanceof RateLimitError
            ? { "Retry-After": String(error.retryAfterSeconds) }
            : undefined;

        return jsonErrorResponse({
          code: error.code,
          message: error.message,
          status: error.status,
          requestId,
          headers,
        });
      }

      if (error instanceof ZodError) {
        const message = error.issues[0]?.message ?? "Request validation failed.";
        return jsonErrorResponse({
          code: "VALIDATION_ERROR",
          message,
          status: 422,
          requestId,
        });
      }

      reqLogger.error(
        {
          err: error,
          clinicId,
          userId,
        },
        "Unhandled error in authenticated API route"
      );

      return jsonErrorResponse({
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected server error occurred.",
        status: 500,
        requestId,
      });
    }
  };
}
