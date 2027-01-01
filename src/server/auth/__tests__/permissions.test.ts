import { afterEach, describe, expect, it } from "vitest";
import {
  GRANTABLE_DESK_PERMISSIONS,
  PERMISSIONS,
  ROLE_DEFAULT_PERMISSIONS,
  hasPermission,
  isValidPermission,
  resolveEffectivePermissions,
} from "@/server/auth/permissions";
import { getAuthEnv, resetServerEnvCache } from "@/server/lib/env";
import { EnvError } from "@/server/lib/errors";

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
