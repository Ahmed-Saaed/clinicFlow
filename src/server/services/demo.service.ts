import { createHash } from "node:crypto";
import { z } from "zod";
import { DEMO_IDS, seedDemoClinic } from "../../../prisma/seed";
import { getSystemDb } from "@/server/db/prisma";
import { getAuthEnv, getDemoSandboxEnv } from "@/server/lib/env";
import { ForbiddenError, NotFoundError, RateLimitError } from "@/server/lib/errors";
import { CLINIC_TIMEZONE, getTodayCairoDateString, nowUtc } from "@/server/lib/time";

// ============================================================================
// Constants & Schemas
// ============================================================================

export const DEMO_CSV_MAX_ROWS = 50;

export const demoRoleSchema = z.enum(["OWNER", "DESK"]);
export type DemoRole = z.infer<typeof demoRoleSchema>;

export const demoEnterSchema = z.object({
  role: demoRoleSchema.default("OWNER"),
});

export const demoSwitchRoleSchema = z.object({
  role: demoRoleSchema,
  currentPath: z.string().max(200).optional(),
});

export const DEMO_ROLE_MAP: Record<DemoRole, { userId: string; email: string }> = {
  OWNER: {
    userId: DEMO_IDS.ownerUser,
    email: "owner.demo@clinicflow.example",
  },
  DESK: {
    userId: DEMO_IDS.deskUser,
    email: "desk.demo@clinicflow.example",
  },
};

export const CANONICAL_DEMO_USER_IDS = new Set<string>([
  DEMO_IDS.ownerUser,
  DEMO_IDS.deskUser,
]);

const KNOWN_WORKSPACE_PATH_PREFIXES = [
  "/desk",
  "/appointments",
  "/measurement",
  "/materials",
  "/settings",
];

// ============================================================================
// Pure Helpers
// ============================================================================

/**
 * Returns true when `userId` is one of the two canonical fictional demo users.
 */
export function isCanonicalDemoUser(userId: string): boolean {
  return CANONICAL_DEMO_USER_IDS.has(userId);
}

/**
 * Computes the safe post-switch workspace route for a demo visitor.
 *
 * When switching to `DESK` while currently on `/settings`, redirects cleanly
 * to `/desk` so the visitor never lands on a `403 Access restricted` wall.
 */
export function resolveDemoPostSwitchPath(
  targetRole: DemoRole,
  currentPath?: string
): string {
  const trimmed = currentPath?.trim() ?? "";
  // Strip optional leading locale prefix (/ar or /en) so comparisons stay locale-agnostic.
  const withoutLocale = trimmed.replace(/^\/(ar|en)(?=\/|$)/, "") || "/";

  const isKnownWorkspacePath = KNOWN_WORKSPACE_PATH_PREFIXES.some(
    (prefix) => withoutLocale === prefix || withoutLocale.startsWith(`${prefix}/`)
  );

  if (!isKnownWorkspacePath) {
    return "/desk";
  }

  if (
    targetRole === "DESK" &&
    (withoutLocale.startsWith("/settings") || withoutLocale.startsWith("/materials"))
  ) {
    return "/desk";
  }

  return withoutLocale;
}

/**
 * Hashes a client IP with `BETTER_AUTH_SECRET` so PostgreSQL rate-limit keys
 * never persist raw visitor IP addresses.
 */
export function hashClientIpForRateLimit(rawIp: string): string {
  const secret = getAuthEnv().secret;
  return createHash("sha256").update(`${secret}:${rawIp}`).digest("hex").slice(0, 32);
}

/**
 * Extracts the first valid client IP from standard reverse-proxy headers.
 */
export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && first.length > 0 && first.length <= 64) {
      return first;
    }
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && realIp.length > 0 && realIp.length <= 64) {
    return realIp;
  }

  return "unknown";
}

// ============================================================================
// Durable PostgreSQL Rate Limiting (reusing Better Auth `RateLimit` table)
// ============================================================================

export interface DemoRateLimitOptions {
  key: string;
  windowSeconds: number;
  maxRequests: number;
  message: string;
  now?: Date;
}

/**
 * Enforces a fixed-window rate limit backed by PostgreSQL (`RateLimit` table)
 * so limits hold across Vercel serverless cold starts with zero extra infra.
 *
 * Throws `RateLimitError` (429 with `retryAfterSeconds`) when exceeded.
 */
export async function enforceDemoRateLimit(
  options: DemoRateLimitOptions
): Promise<void> {
  const systemDb = getSystemDb();
  const nowMs = (options.now ?? nowUtc()).getTime();
  const windowMs = options.windowSeconds * 1000;

  await systemDb.$transaction(async (tx) => {
    const existing = await tx.rateLimit.findUnique({
      where: { key: options.key },
    });

    if (!existing) {
      await tx.rateLimit.create({
        data: {
          id: options.key,
          key: options.key,
          count: 1,
          lastRequest: BigInt(nowMs),
        },
      });
      return;
    }

    const lastRequestMs = Number(existing.lastRequest);
    const elapsedMs = nowMs - lastRequestMs;

    if (elapsedMs >= windowMs) {
      await tx.rateLimit.update({
        where: { key: options.key },
        data: {
          count: 1,
          lastRequest: BigInt(nowMs),
        },
      });
      return;
    }

    if (existing.count >= options.maxRequests) {
      const remainingMs = Math.max(1000, windowMs - elapsedMs);
      throw new RateLimitError(options.message, Math.ceil(remainingMs / 1000));
    }

    await tx.rateLimit.update({
      where: { key: options.key },
      data: {
        count: { increment: 1 },
      },
    });
  });
}

// ============================================================================
// Demo Freshness & Atomic Reset
// ============================================================================

/**
 * Asserts that `DEMO_SANDBOX_ENABLED` resolves to `true`, throwing `404` when
 * the sandbox is disabled so disabled deployments expose no demo entry surface.
 */
export function assertDemoSandboxEnabled(): { password: string } {
  const env = getDemoSandboxEnv();
  if (!env.enabled) {
    throw new NotFoundError("Interactive demo sandbox is not enabled.");
  }
  return { password: env.password };
}

/**
 * Returns true if the demo clinic is missing its anchor appointment or if its
 * seeded Today appointment belongs to an earlier Cairo calendar day.
 */
export async function isDemoDataStale(now: Date = nowUtc()): Promise<boolean> {
  const systemDb = getSystemDb();
  const anchor = await systemDb.appointment.findFirst({
    where: {
      id: DEMO_IDS.appointment1,
      clinicId: DEMO_IDS.clinic,
    },
    select: { startsAt: true },
  });

  if (!anchor) {
    return true;
  }

  const todayCairo = getTodayCairoDateString(now, CLINIC_TIMEZONE);
  const anchorCairo = getTodayCairoDateString(anchor.startsAt, CLINIC_TIMEZONE);
  return anchorCairo !== todayCairo;
}

/**
 * Atomically deletes visitor-created operational rows scoped STRICTLY to
 * `DEMO_IDS.clinic` (preserving active demo `Session` rows so visitors stay
 * signed in) and re-seeds the clean relative Cairo baseline.
 */
export async function resetDemoClinicData(options?: {
  actorUserId?: string | null;
  actorSource?: "MANUAL" | "JOB";
  now?: Date;
}): Promise<{ resetAtUtc: string; dateCairo: string }> {
  const systemDb = getSystemDb();
  const resetNow = options?.now ?? nowUtc();
  const dateCairo = getTodayCairoDateString(resetNow, CLINIC_TIMEZONE);

  // Verify clinic safety before deleting anything: if it exists, it MUST be isDemo = true.
  const existingClinic = await systemDb.clinic.findUnique({
    where: { id: DEMO_IDS.clinic },
    select: { id: true, isDemo: true },
  });

  if (existingClinic && !existingClinic.isDemo) {
    throw new ForbiddenError(
      "Refusing to reset a clinic that is not flagged as isDemo = true."
    );
  }

  if (existingClinic) {
    await systemDb.$transaction(async (tx) => {
      // Delete operational child tables first to satisfy foreign keys,
      // scoped strictly to DEMO_IDS.clinic. Sessions and memberships are preserved.
      await tx.messageEvent.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.reminder.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.appointment.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.patientConsent.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.phoneTombstone.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.approvalChaseTask.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.approvalRequest.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.patient.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.notification.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.stockMovement.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.materialPriceObservation.deleteMany({
        where: { clinicId: DEMO_IDS.clinic },
      });
      await tx.materialPriceAlertRule.deleteMany({
        where: { clinicId: DEMO_IDS.clinic },
      });
      await tx.material.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
      await tx.supplier.deleteMany({ where: { clinicId: DEMO_IDS.clinic } });
    });
  }

  await seedDemoClinic(systemDb, {
    anchorDateUtc: resetNow,
    skipProductionCheck: true,
  });

  await systemDb.auditLog.create({
    data: {
      clinicId: DEMO_IDS.clinic,
      actorUserId: options?.actorUserId ?? null,
      actorSource: options?.actorSource ?? "JOB",
      action: "demo.reset",
      entityType: "Clinic",
      entityId: DEMO_IDS.clinic,
      metadata: {
        dateCairo,
        isDemo: true,
      },
    },
  });

  return {
    resetAtUtc: resetNow.toISOString(),
    dateCairo,
  };
}

/**
 * Ensures the demo clinic has fresh Today/Tomorrow Cairo fixtures before a
 * visitor enters the sandbox. Returns true if a reset ran.
 */
export async function ensureFreshDemoClinic(now: Date = nowUtc()): Promise<boolean> {
  const stale = await isDemoDataStale(now);
  if (!stale) {
    return false;
  }

  await resetDemoClinicData({
    actorUserId: null,
    actorSource: "JOB",
    now,
  });
  return true;
}
