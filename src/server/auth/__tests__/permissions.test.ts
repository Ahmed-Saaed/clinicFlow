import { afterEach, describe, expect, it } from "vitest";
import {
  GRANTABLE_DESK_PERMISSIONS,
  PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  hasPermission,
  isValidPermission,
  resolveEffectivePermissions,
} from "@/server/auth/permissions";
import {
  requirePermission,
  requireRole,
  type AuthContext,
} from "@/server/auth/session";
import { getAuthEnv, resetServerEnvCache } from "@/server/lib/env";
import {
  ConflictError,
  EnvError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@/server/lib/errors";
import {
  createStaffSchema,
  formatWorkspaceContext,
  listStaffQuerySchema,
  switchWorkspaceSchema,
  updateClinicSettingsSchema,
  updateStaffSchema,
} from "@/server/services/workspace.service";

describe("canonical permission catalog and role matrix", () => {
  it("gives OWNER and OPERATOR every canonical permission by default", () => {
    const ownerPerms = resolveEffectivePermissions("OWNER");
    const operatorPerms = resolveEffectivePermissions("OPERATOR");

    for (const permission of PERMISSIONS) {
      expect(hasPermission({ effectivePermissions: ownerPerms }, permission)).toBe(
        true
      );
      expect(hasPermission({ effectivePermissions: operatorPerms }, permission)).toBe(
        true
      );
    }
  });

  it("enforces least privilege defaults for DESK", () => {
    const deskPerms = resolveEffectivePermissions("DESK");

    expect(
      hasPermission({ effectivePermissions: deskPerms }, "appointments.read")
    ).toBe(true);
    expect(hasPermission({ effectivePermissions: deskPerms }, "patients.write")).toBe(
      true
    );
    expect(hasPermission({ effectivePermissions: deskPerms }, "approvals.chase")).toBe(
      true
    );

    // Sensitive governance and supplier price permissions are OFF by default.
    expect(
      hasPermission({ effectivePermissions: deskPerms }, "materials.price.read")
    ).toBe(false);
    expect(
      hasPermission({ effectivePermissions: deskPerms }, "materials.price.write")
    ).toBe(false);
    expect(
      hasPermission({ effectivePermissions: deskPerms }, "clinic.settings.write")
    ).toBe(false);
    expect(hasPermission({ effectivePermissions: deskPerms }, "staff.manage")).toBe(
      false
    );
    expect(hasPermission({ effectivePermissions: deskPerms }, "audit.read")).toBe(
      false
    );
  });

  it("applies additive valid extra permissions and ignores unknown legacy strings", () => {
    const deskPerms = resolveEffectivePermissions("DESK", [
      "materials.price.read",
      "prices:read", // legacy unknown string should be ignored safely
      "not.a.real.permission",
    ]);

    expect(
      hasPermission({ effectivePermissions: deskPerms }, "materials.price.read")
    ).toBe(true);
    expect(
      hasPermission({ effectivePermissions: deskPerms }, "materials.price.write")
    ).toBe(false);
    expect(deskPerms.size).toBe(ROLE_DEFAULT_PERMISSIONS.DESK.length + 1);
  });

  it("validates canonical permission strings and exposes grantable Desk permissions", () => {
    expect(isValidPermission("staff.manage")).toBe(true);
    expect(isValidPermission("prices:read")).toBe(false);
    expect(GRANTABLE_DESK_PERMISSIONS).toContain("materials.price.read");
    expect(GRANTABLE_DESK_PERMISSIONS).not.toContain("appointments.read");
  });
});

describe("lazy Better Auth environment validation", () => {
  const originalSecret = process.env.BETTER_AUTH_SECRET;
  const originalUrl = process.env.BETTER_AUTH_URL;
  const originalTrusted = process.env.BETTER_AUTH_TRUSTED_ORIGINS;

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = originalSecret;

    if (originalUrl === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = originalUrl;

    if (originalTrusted === undefined) {
      delete process.env.BETTER_AUTH_TRUSTED_ORIGINS;
    } else {
      process.env.BETTER_AUTH_TRUSTED_ORIGINS = originalTrusted;
    }

    resetServerEnvCache();
  });

  it("fails loudly with EnvError when BETTER_AUTH_SECRET is missing or too short", () => {
    process.env.BETTER_AUTH_SECRET = "too-short";
    process.env.BETTER_AUTH_URL = "http://localhost:3000";
    resetServerEnvCache();

    expect(() => getAuthEnv()).toThrow(EnvError);
  });

  it("parses valid auth env and deduplicates trustedOrigins", () => {
    process.env.BETTER_AUTH_SECRET = "a".repeat(40);
    process.env.BETTER_AUTH_URL = "http://localhost:3000";
    process.env.BETTER_AUTH_TRUSTED_ORIGINS =
      "https://preview.clinicflow.example, http://localhost:3000 ";
    resetServerEnvCache();

    const env = getAuthEnv();
    expect(env.baseURL).toBe("http://localhost:3000");
    expect(env.trustedOrigins).toEqual([
      "http://localhost:3000",
      "https://preview.clinicflow.example",
    ]);
  });
});

function buildStubAuthContext(
  role: "OWNER" | "DESK" | "OPERATOR",
  extraPermissions: string[] = []
): AuthContext {
  return {
    clinicId: "00000000-0000-4000-8000-000000000001",
    userId: "00000000-0000-4000-8000-000000000011",
    role,
    sessionId: "00000000-0000-4000-8000-000000000099",
    membershipId: "00000000-0000-4000-8000-000000000021",
    effectivePermissions: resolveEffectivePermissions(role, extraPermissions),
    user: {
      id: "00000000-0000-4000-8000-000000000011",
      email: "staff@clinicflow.test",
      displayName: "Staff Member",
      image: null,
    },
    activeClinic: {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Test Clinic",
      slug: "test-clinic",
      defaultLocale: "AR",
      timezone: "Africa/Cairo",
      defaultCurrency: "EGP",
      reminderSendHour: 18,
      allowNegativeStock: false,
      defaultLowStockThreshold: 5,
      isDemo: false,
    },
    availableClinics: [
      {
        id: "00000000-0000-4000-8000-000000000001",
        name: "Test Clinic",
        slug: "test-clinic",
        role,
        isDemo: false,
      },
    ],
  };
}

describe("server authorization guards and workspace serialization (AC-3, AC-4)", () => {
  it("allows matching permissions and roles and throws ForbiddenError otherwise", () => {
    const deskCtx = buildStubAuthContext("DESK");
    expect(() => requirePermission(deskCtx, "appointments.read")).not.toThrow();
    expect(() => requirePermission(deskCtx, "materials.price.read")).toThrow(
      ForbiddenError
    );
    expect(() => requireRole(deskCtx, ["DESK"])).not.toThrow();
    expect(() => requireRole(deskCtx, ["OWNER", "OPERATOR"])).toThrow(ForbiddenError);
  });

  it("serializes AuthContext into WorkspaceContextResponse with array permissions", () => {
    const ctx = buildStubAuthContext("DESK", ["materials.price.read"]);
    const dto = formatWorkspaceContext(ctx);

    expect(dto.activeClinic.id).toBe(ctx.clinicId);
    expect(dto.membership.role).toBe("DESK");
    expect(dto.membership.effectivePermissions).toContain("materials.price.read");
    expect(dto.membership.effectivePermissions).toContain("appointments.read");
    expect(dto.availableClinics).toHaveLength(1);
  });

  it("exposes expected HTTP status codes on typed auth error classes", () => {
    expect(new UnauthorizedError().status).toBe(401);
    expect(new ForbiddenError().status).toBe(403);
    expect(new NotFoundError().status).toBe(404);
    expect(new ConflictError("conflict").status).toBe(409);
  });
});

describe("workspace API Zod validation schemas (AC-5, AC-6)", () => {
  it("validates switchWorkspaceSchema UUIDs", () => {
    expect(
      switchWorkspaceSchema.safeParse({
        clinicId: "00000000-0000-4000-8000-000000000001",
      }).success
    ).toBe(true);
    expect(switchWorkspaceSchema.safeParse({ clinicId: "not-a-uuid" }).success).toBe(
      false
    );
  });

  it("applies pagination bounds and boolean coercion in listStaffQuerySchema", () => {
    const defaults = listStaffQuerySchema.parse({});
    expect(defaults.limit).toBe(20);
    expect(defaults.includeInactive).toBe(false);

    const parsed = listStaffQuerySchema.parse({
      limit: "50",
      includeInactive: "true",
    });
    expect(parsed.limit).toBe(50);
    expect(parsed.includeInactive).toBe(true);

    expect(listStaffQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
    expect(listStaffQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
  });

  it("enforces createStaffSchema email, name, role, and password length boundaries", () => {
    expect(
      createStaffSchema.safeParse({
        email: "new@clinic.example",
        displayName: "Mona Hassan",
        role: "DESK",
      }).success
    ).toBe(true);

    expect(
      createStaffSchema.safeParse({
        email: "new@clinic.example",
        displayName: "Mona Hassan",
        role: "DESK",
        initialPassword: "short",
      }).success
    ).toBe(false);

    expect(
      createStaffSchema.safeParse({
        email: "bad-email",
        displayName: "Mona Hassan",
        role: "DESK",
      }).success
    ).toBe(false);
  });

  it("rejects empty payloads in updateStaffSchema and updateClinicSettingsSchema", () => {
    expect(updateStaffSchema.safeParse({}).success).toBe(false);
    expect(updateStaffSchema.safeParse({ active: false }).success).toBe(true);

    expect(updateClinicSettingsSchema.safeParse({}).success).toBe(false);
    expect(updateClinicSettingsSchema.safeParse({ reminderSendHour: 24 }).success).toBe(
      false
    );
    expect(
      updateClinicSettingsSchema.safeParse({ defaultLowStockThreshold: -1 }).success
    ).toBe(false);
    expect(
      updateClinicSettingsSchema.safeParse({
        reminderSendHour: 18,
        defaultLowStockThreshold: 0,
      }).success
    ).toBe(true);
  });
});
