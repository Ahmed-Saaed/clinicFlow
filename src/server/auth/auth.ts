import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { getSystemDb } from "@/server/db/prisma";
import { getAuthEnv, getNodeEnv } from "@/server/lib/env";
import { logger } from "@/server/lib/logger";

// Generic credential failure message shared across unknown email, wrong password,
// disabled accounts, and users without active clinic memberships to prevent
// account enumeration.
const GENERIC_SIGN_IN_ERROR = "Invalid email or password";

/**
 * Resolves the active clinic ID for a user at sign-in or sign-out time.
 *
 * Uses the session's `activeClinicId` if the user still has an active membership
 * in that clinic; otherwise falls back to their earliest active membership.
 */
async function resolveActiveClinicIdForUser(
  userId: string,
  preferredClinicId?: string | null
): Promise<string | null> {
  const db = getSystemDb();

  if (preferredClinicId) {
    const preferred = await db.clinicMembership.findFirst({
      where: {
        userId,
        clinicId: preferredClinicId,
        active: true,
      },
      select: { clinicId: true },
    });

    if (preferred) {
      return preferred.clinicId;
    }
  }

  const firstActive = await db.clinicMembership.findFirst({
    where: {
      userId,
      active: true,
    },
    orderBy: { createdAt: "asc" },
    select: { clinicId: true },
  });

  return firstActive?.clinicId ?? null;
}

/**
 * Writes a redacted auth lifecycle event to `audit_logs` without failing the
 * primary auth operation if the user has no active membership.
 */
async function recordAuthAuditEvent(options: {
  clinicId: string;
  userId: string;
  sessionId: string;
  action: "auth.sign_in" | "auth.sign_out";
}): Promise<void> {
  try {
    const db = getSystemDb();
    await db.auditLog.create({
      data: {
        clinicId: options.clinicId,
        actorUserId: options.userId,
        actorSource: "MANUAL",
        action: options.action,
        entityType: "session",
        entityId: options.sessionId,
        metadata: {},
      },
    });
  } catch (error) {
    // Log sanitized failure without leaking tokens, emails, or passwords.
    logger.warn(
      {
        err: error,
        action: options.action,
        clinicId: options.clinicId,
      },
      "Failed to write auth lifecycle audit log"
    );
  }
}

/**
 * Constructs the Better Auth server instance for ClinicFlow.
 *
 * Kept behind a lazy singleton (`getAuth()`) so Next.js builds succeed in CI
 * without live production auth secrets while failing loudly on first runtime call.
 */
function createAuthInstance() {
  const authEnv = getAuthEnv();
  const isProduction = getNodeEnv() === "production";

  return betterAuth({
    appName: "ClinicFlow",
    secret: authEnv.secret,
    baseURL: authEnv.baseURL,
    basePath: "/api/auth",
    trustedOrigins: authEnv.trustedOrigins,

    database: prismaAdapter(getSystemDb(), {
      provider: "postgresql",
    }),

    // Map Better Auth's required `name` field onto Spec 0002's `User.displayName`.
    user: {
      fields: {
        name: "displayName",
      },
    },

    // Store sessions strictly in PostgreSQL with cookie caching disabled so
    // `User.status = DISABLED` and `ClinicMembership.active = false` take effect
    // immediately on the next request.
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // 24 hours sliding refresh
      freshAge: 60 * 60, // 1 hour fresh window for sensitive actions
      cookieCache: {
        enabled: false,
      },
      additionalFields: {
        activeClinicId: {
          type: "string",
          required: false,
        },
      },
    },

    // Concierge onboarding only: public self-signup is permanently disabled.
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
    },

    // Database-backed rate limiting persists across Vercel serverless cold starts
    // without requiring Redis.
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": {
          window: 60,
          max: 5,
        },
        "/change-password": {
          window: 60,
          max: 3,
        },
      },
    },

    advanced: {
      database: {
        generateId: "uuid",
      },
      cookiePrefix: "clinicflow",
      useSecureCookies: isProduction,
      disableCSRFCheck: false,
      disableOriginCheck: false,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
      ipAddress: {
        ipAddressHeaders: ["x-forwarded-for", "x-real-ip"],
        disableIpTracking: false,
      },
    },

    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const db = getSystemDb();
            const user = await db.user.findUnique({
              where: { id: session.userId },
              select: { status: true },
            });

            if (!user || user.status !== "ACTIVE") {
              throw new APIError("UNAUTHORIZED", {
                message: GENERIC_SIGN_IN_ERROR,
              });
            }

            const preferredClinicId =
              typeof session.activeClinicId === "string"
                ? session.activeClinicId
                : null;
            const resolvedClinicId = await resolveActiveClinicIdForUser(
              session.userId,
              preferredClinicId
            );

            if (!resolvedClinicId) {
              throw new APIError("UNAUTHORIZED", {
                message: GENERIC_SIGN_IN_ERROR,
              });
            }

            return {
              data: {
                ...session,
                activeClinicId: resolvedClinicId,
              },
            };
          },
          after: async (session) => {
            const sessionRecord = session as typeof session & {
              activeClinicId?: string | null;
            };
            const clinicId =
              sessionRecord.activeClinicId ??
              (await resolveActiveClinicIdForUser(session.userId));

            if (clinicId) {
              await recordAuthAuditEvent({
                clinicId,
                userId: session.userId,
                sessionId: session.id,
                action: "auth.sign_in",
              });
            }
          },
        },
        delete: {
          before: async (session) => {
            const sessionRecord = session as typeof session & {
              activeClinicId?: string | null;
            };
            const clinicId = await resolveActiveClinicIdForUser(
              session.userId,
              sessionRecord.activeClinicId
            );

            if (clinicId) {
              await recordAuthAuditEvent({
                clinicId,
                userId: session.userId,
                sessionId: session.id,
                action: "auth.sign_out",
              });
            }
          },
        },
      },
    },
  });
}

export type ClinicFlowAuth = ReturnType<typeof createAuthInstance>;

// Cache the Better Auth instance across requests in development/production.
const globalForAuth = globalThis as typeof globalThis & {
  __clinicFlowAuth?: ClinicFlowAuth;
};

/**
 * Returns the lazily initialized Better Auth server instance.
 */
export function getAuth(): ClinicFlowAuth {
  if (globalForAuth.__clinicFlowAuth) {
    return globalForAuth.__clinicFlowAuth;
  }

  const instance = createAuthInstance();
  globalForAuth.__clinicFlowAuth = instance;
  return instance;
}

/**
 * Resets the cached Better Auth instance. Used in tests that swap auth env vars.
 */
export function resetAuthCache(): void {
  globalForAuth.__clinicFlowAuth = undefined;
}
