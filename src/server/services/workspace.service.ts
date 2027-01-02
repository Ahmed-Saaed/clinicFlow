import { randomBytes } from "node:crypto";
import type { ClinicRole, Locale, UserStatus } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import {
  permissionSchema,
  resolveEffectivePermissions,
  type Permission,
} from "@/server/auth/permissions";
import type {
  ActiveClinicDetails,
  AuthContext,
  AvailableClinicSummary,
} from "@/server/auth/session";
import { getSystemDb } from "@/server/db/prisma";
import { getTenantDb } from "@/server/db/tenant";
import {
  ConflictError,
  DemoActionRestrictedError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/server/lib/errors";
import { isCanonicalDemoUser } from "@/server/services/demo.service";

// ============================================================================
// Validation Schemas
// ============================================================================

export const switchWorkspaceSchema = z.object({
  clinicId: z.string().uuid("clinicId must be a valid UUID."),
});

export const listStaffQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().uuid("cursor must be a valid UUID.").optional(),
  includeInactive: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => value === true || value === "true"),
});

export const createStaffSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  displayName: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters.")
    .max(120, "Display name must be 120 characters or fewer."),
  role: z.enum(["OWNER", "DESK", "OPERATOR"]),
  permissions: z.array(permissionSchema).optional(),
  initialPassword: z
    .string()
    .min(10, "Initial password must be at least 10 characters.")
    .max(128, "Initial password must be 128 characters or fewer.")
    .optional(),
});

export const updateStaffSchema = z
  .object({
    role: z.enum(["OWNER", "DESK", "OPERATOR"]).optional(),
    permissions: z.array(permissionSchema).optional(),
    active: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.role !== undefined ||
      data.permissions !== undefined ||
      data.active !== undefined,
    {
      message: "At least one field (role, permissions, or active) must be provided.",
    }
  );

export const updateClinicSettingsSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Clinic name must be at least 2 characters.")
      .max(120, "Clinic name must be 120 characters or fewer.")
      .optional(),
    defaultLocale: z.enum(["AR", "EN"]).optional(),
    reminderSendHour: z
      .number()
      .int("Reminder send hour must be a whole number.")
      .min(0, "Reminder send hour must be between 0 and 23.")
      .max(23, "Reminder send hour must be between 0 and 23.")
      .optional(),
    allowNegativeStock: z.boolean().optional(),
    defaultLowStockThreshold: z
      .number()
      .int("Default low stock threshold must be a whole number.")
      .min(0, "Default low stock threshold cannot be negative.")
      .max(100000, "Default low stock threshold is too large.")
      .optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.defaultLocale !== undefined ||
      data.reminderSendHour !== undefined ||
      data.allowNegativeStock !== undefined ||
      data.defaultLowStockThreshold !== undefined,
    {
      message: "At least one clinic setting must be provided.",
    }
  );

// ============================================================================
// Response DTOs
// ============================================================================

export interface WorkspaceContextResponse {
  user: {
    id: string;
    email: string;
    displayName: string;
    image: string | null;
  };
  activeClinic: ActiveClinicDetails;
  membership: {
    id: string;
    role: ClinicRole;
    effectivePermissions: Permission[];
  };
  availableClinics: AvailableClinicSummary[];
}

export interface StaffMemberDto {
  membershipId: string;
  userId: string;
  email: string;
  displayName: string;
  userStatus: UserStatus;
  role: ClinicRole;
  permissions: Permission[];
  effectivePermissions: Permission[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// Helpers
// ============================================================================

const PASSWORD_ALPHABET =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";

/**
 * Generates a cryptographically random 16-character one-time password for
 * newly created staff accounts when the Owner does not supply an initial password.
 */
function generateInitialPassword(length = 16): string {
  const bytes = randomBytes(length);
  let result = "";
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[i] ?? 0;
    const char = PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length] ?? "A";
    result += char;
  }
  return result;
}

/**
 * Deduplicates and validates permission arrays.
 */
function normalizePermissions(permissions?: readonly Permission[]): Permission[] {
  if (!permissions || permissions.length === 0) {
    return [];
  }
  return Array.from(new Set(permissions));
}

function toStaffMemberDto(row: {
  id: string;
  userId: string;
  role: ClinicRole;
  permissions: string[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  user: {
    email: string;
    displayName: string;
    status: UserStatus;
  };
}): StaffMemberDto {
  const effectivePermissions = Array.from(
    resolveEffectivePermissions(row.role, row.permissions)
  );
  const explicitPermissions = row.permissions.filter(
    (p): p is Permission => permissionSchema.safeParse(p).success
  );

  return {
    membershipId: row.id,
    userId: row.userId,
    email: row.user.email,
    displayName: row.user.displayName,
    userStatus: row.user.status,
    role: row.role,
    permissions: explicitPermissions,
    effectivePermissions,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Serializes a verified server-side `AuthContext` into the JSON payload
 * returned by `GET /api/workspace/context` and `POST /api/workspace/switch`.
 */
export function formatWorkspaceContext(ctx: AuthContext): WorkspaceContextResponse {
  return {
    user: ctx.user,
    activeClinic: ctx.activeClinic,
    membership: {
      id: ctx.membershipId,
      role: ctx.role,
      effectivePermissions: Array.from(ctx.effectivePermissions),
    },
    availableClinics: ctx.availableClinics,
  };
}

// ============================================================================
// Domain Service Functions
// ============================================================================

/**
 * Switches the signed-in user's active clinic workspace on their PostgreSQL session.
 *
 * Refuses with `403 ForbiddenError` unless the user holds an `active = true`
 * `ClinicMembership` in `targetClinicId`.
 */
export async function switchWorkspace(
  ctx: AuthContext,
  targetClinicId: string
): Promise<WorkspaceContextResponse> {
  const systemDb = getSystemDb();

  const targetMembership = await systemDb.clinicMembership.findFirst({
    where: {
      userId: ctx.userId,
      clinicId: targetClinicId,
      active: true,
    },
    include: {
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
  });

  if (!targetMembership) {
    throw new ForbiddenError(
      "You do not have an active membership in the requested clinic workspace."
    );
  }

  await systemDb.session.update({
    where: { id: ctx.sessionId },
    data: { activeClinicId: targetClinicId },
  });

  const nextEffectivePermissions = resolveEffectivePermissions(
    targetMembership.role,
    targetMembership.permissions
  );

  const nextCtx: AuthContext = {
    ...ctx,
    clinicId: targetMembership.clinicId,
    role: targetMembership.role,
    membershipId: targetMembership.id,
    effectivePermissions: nextEffectivePermissions,
    activeClinic: targetMembership.clinic,
  };

  // Write the switch audit event scoped to the newly selected clinic.
  const nextTenantDb = getTenantDb(nextCtx);
  await nextTenantDb.auditLog.create({
    data: {
      clinicId: nextCtx.clinicId,
      actorUserId: ctx.userId,
      actorSource: "MANUAL",
      action: "workspace.switched",
      entityType: "clinic",
      entityId: targetClinicId,
      metadata: {
        fromClinicId: ctx.clinicId,
        toClinicId: targetClinicId,
      },
    },
  });

  return formatWorkspaceContext(nextCtx);
}

/**
 * Lists staff memberships for the caller's active clinic with cursor pagination.
 */
export async function listClinicStaff(
  ctx: AuthContext,
  options: z.infer<typeof listStaffQuerySchema>
): Promise<{ items: StaffMemberDto[]; nextCursor: string | null }> {
  const tenantDb = getTenantDb(ctx);

  const rows = await tenantDb.clinicMembership.findMany({
    where: options.includeInactive ? {} : { active: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: options.limit + 1,
    ...(options.cursor
      ? {
          cursor: { id: options.cursor },
          skip: 1,
        }
      : {}),
    include: {
      user: {
        select: {
          email: true,
          displayName: true,
          status: true,
        },
      },
    },
  });

  let nextCursor: string | null = null;
  if (rows.length > options.limit) {
    rows.pop();
    nextCursor = rows[rows.length - 1]?.id ?? null;
  }

  return {
    items: rows.map(toStaffMemberDto),
    nextCursor,
  };
}

/**
 * Creates a new staff user or attaches an existing user to the caller's clinic.
 *
 * When a brand-new user is created without an Owner-supplied `initialPassword`,
 * returns a one-time `generatedPassword` once in the HTTP 201 response and never
 * logs or stores it in plaintext.
 */
export async function createOrAttachClinicStaff(
  ctx: AuthContext,
  input: z.infer<typeof createStaffSchema>
): Promise<{ membership: StaffMemberDto; generatedPassword?: string }> {
  if (input.role === "OPERATOR" && ctx.role !== "OPERATOR") {
    throw new ForbiddenError("Only a platform Operator may assign the OPERATOR role.");
  }

  const normalizedEmail = input.email.toLowerCase();
  const normalizedPermissions = normalizePermissions(input.permissions);
  const systemDb = getSystemDb();
  const tenantDb = getTenantDb(ctx);

  const existingUser = await systemDb.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      email: true,
      displayName: true,
      status: true,
    },
  });

  if (existingUser) {
    const existingMembership = await tenantDb.clinicMembership.findFirst({
      where: { userId: existingUser.id },
      select: { id: true },
    });

    if (existingMembership) {
      throw new ConflictError("This user already has a membership in this clinic.");
    }

    const created = await tenantDb.$transaction(async (tx) => {
      const membership = await tx.clinicMembership.create({
        data: {
          clinicId: ctx.clinicId,
          userId: existingUser.id,
          role: input.role,
          permissions: normalizedPermissions,
          active: true,
        },
        include: {
          user: {
            select: {
              email: true,
              displayName: true,
              status: true,
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: "staff.created",
          entityType: "clinic_membership",
          entityId: membership.id,
          metadata: {
            role: membership.role,
            permissionCount: normalizedPermissions.length,
            attachedExistingUser: true,
          },
        },
      });

      return membership;
    });

    return { membership: toStaffMemberDto(created) };
  }

  // Brand-new staff user: hash initial or server-generated password with Better Auth scrypt.
  const generatedPassword = input.initialPassword
    ? undefined
    : generateInitialPassword(16);
  const plainPassword = input.initialPassword ?? generatedPassword;
  if (!plainPassword) {
    throw new ValidationError("Unable to initialize staff password.");
  }

  const passwordHash = await hashPassword(plainPassword);

  const created = await systemDb.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: normalizedEmail,
        emailVerified: true,
        displayName: input.displayName,
        status: "ACTIVE",
      },
      select: {
        id: true,
        email: true,
        displayName: true,
        status: true,
      },
    });

    await tx.account.create({
      data: {
        accountId: user.id,
        providerId: "credential",
        userId: user.id,
        password: passwordHash,
      },
    });

    const membership = await tx.clinicMembership.create({
      data: {
        clinicId: ctx.clinicId,
        userId: user.id,
        role: input.role,
        permissions: normalizedPermissions,
        active: true,
      },
      include: {
        user: {
          select: {
            email: true,
            displayName: true,
            status: true,
          },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        clinicId: ctx.clinicId,
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
        action: "staff.created",
        entityType: "clinic_membership",
        entityId: membership.id,
        metadata: {
          role: membership.role,
          permissionCount: normalizedPermissions.length,
          attachedExistingUser: false,
        },
      },
    });

    return membership;
  });

  return {
    membership: toStaffMemberDto(created),
    ...(generatedPassword ? { generatedPassword } : {}),
  };
}

/**
 * Updates a staff member's role, explicit permission grants, or active status.
 *
 * Enforces:
 * - Strict clinic scoping via `getTenantDb(ctx)` (cross-clinic IDs return `404`).
 * - Owners cannot deactivate themselves (`409`).
 * - A clinic can never lose its last active `OWNER` (`409`).
 * - Deactivating a membership immediately revokes or clears that user's active
 *   sessions for this clinic.
 */
export async function updateClinicStaff(
  ctx: AuthContext,
  membershipId: string,
  input: z.infer<typeof updateStaffSchema>
): Promise<{ membership: StaffMemberDto }> {
  const idCheck = z.string().uuid().safeParse(membershipId);
  if (!idCheck.success) {
    throw new ValidationError("membershipId must be a valid UUID.");
  }

  if (input.role === "OPERATOR" && ctx.role !== "OPERATOR") {
    throw new ForbiddenError("Only a platform Operator may assign the OPERATOR role.");
  }

  const tenantDb = getTenantDb(ctx);

  const { updated, wasDeactivated, targetUserId } = await tenantDb.$transaction(
    async (tx) => {
      const target = await tx.clinicMembership.findFirst({
        where: { id: membershipId },
        include: {
          user: {
            select: {
              email: true,
              displayName: true,
              status: true,
            },
          },
        },
      });

      if (!target) {
        throw new NotFoundError("Staff membership not found.");
      }

      if (ctx.activeClinic.isDemo && isCanonicalDemoUser(target.userId)) {
        const isRoleChange = input.role !== undefined && input.role !== target.role;
        const isDeactivating = input.active === false;
        if (isRoleChange || isDeactivating) {
          throw new DemoActionRestrictedError(
            "Canonical demo staff accounts cannot be deactivated or have their role changed."
          );
        }
      }

      if (target.userId === ctx.userId && input.active === false) {
        throw new ConflictError("You cannot deactivate your own clinic membership.");
      }

      const willDeactivate = target.active && input.active === false;
      const willDemoteOwner =
        target.role === "OWNER" &&
        target.active &&
        input.role !== undefined &&
        input.role !== "OWNER";

      if ((target.role === "OWNER" && willDeactivate) || willDemoteOwner) {
        const activeOwnerCount = await tx.clinicMembership.count({
          where: {
            role: "OWNER",
            active: true,
          },
        });

        if (activeOwnerCount <= 1) {
          throw new ConflictError(
            "Cannot deactivate or demote the last active clinic Owner."
          );
        }
      }

      const nextPermissions =
        input.permissions !== undefined
          ? normalizePermissions(input.permissions)
          : undefined;

      const updatedMembership = await tx.clinicMembership.update({
        where: { id: target.id },
        data: {
          ...(input.role !== undefined ? { role: input.role } : {}),
          ...(nextPermissions !== undefined ? { permissions: nextPermissions } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
        include: {
          user: {
            select: {
              email: true,
              displayName: true,
              status: true,
            },
          },
        },
      });

      const auditAction = willDeactivate
        ? "staff.deactivated"
        : !target.active && input.active === true
          ? "staff.reactivated"
          : "staff.updated";

      await tx.auditLog.create({
        data: {
          clinicId: ctx.clinicId,
          actorUserId: ctx.userId,
          actorSource: "MANUAL",
          action: auditAction,
          entityType: "clinic_membership",
          entityId: updatedMembership.id,
          metadata: {
            previousRole: target.role,
            nextRole: updatedMembership.role,
            active: updatedMembership.active,
            permissionCount: updatedMembership.permissions.length,
          },
        },
      });

      return {
        updated: updatedMembership,
        wasDeactivated: willDeactivate,
        targetUserId: target.userId,
      };
    }
  );

  // Immediately revoke or clear active sessions for the deactivated clinic.
  if (wasDeactivated) {
    const systemDb = getSystemDb();
    const remainingActiveMemberships = await systemDb.clinicMembership.count({
      where: {
        userId: targetUserId,
        active: true,
      },
    });

    if (remainingActiveMemberships === 0) {
      await systemDb.session.deleteMany({
        where: { userId: targetUserId },
      });
    } else {
      await systemDb.session.updateMany({
        where: {
          userId: targetUserId,
          activeClinicId: ctx.clinicId,
        },
        data: {
          activeClinicId: null,
        },
      });
    }
  }

  return { membership: toStaffMemberDto(updated) };
}

/**
 * Updates editable clinic workspace settings for the caller's active clinic
 * and records an `AuditLog` entry.
 */
export async function updateClinicSettings(
  ctx: AuthContext,
  input: z.infer<typeof updateClinicSettingsSchema>
): Promise<{ clinic: ActiveClinicDetails }> {
  if (
    ctx.activeClinic.isDemo &&
    input.name !== undefined &&
    input.name !== ctx.activeClinic.name
  ) {
    throw new DemoActionRestrictedError(
      "Renaming the demo clinic is restricted in the interactive sandbox."
    );
  }

  const systemDb = getSystemDb();
  const tenantDb = getTenantDb(ctx);

  const data: {
    name?: string;
    defaultLocale?: Locale;
    reminderSendHour?: number;
    allowNegativeStock?: boolean;
    defaultLowStockThreshold?: number;
  } = {};

  if (input.name !== undefined) data.name = input.name;
  if (input.defaultLocale !== undefined) data.defaultLocale = input.defaultLocale;
  if (input.reminderSendHour !== undefined) {
    data.reminderSendHour = input.reminderSendHour;
  }
  if (input.allowNegativeStock !== undefined) {
    data.allowNegativeStock = input.allowNegativeStock;
  }
  if (input.defaultLowStockThreshold !== undefined) {
    data.defaultLowStockThreshold = input.defaultLowStockThreshold;
  }

  const updatedClinic = await systemDb.clinic.update({
    where: { id: ctx.clinicId },
    data,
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
  });

  await tenantDb.auditLog.create({
    data: {
      clinicId: ctx.clinicId,
      actorUserId: ctx.userId,
      actorSource: "MANUAL",
      action: "clinic.settings_updated",
      entityType: "clinic",
      entityId: ctx.clinicId,
      metadata: {
        updatedFields: Object.keys(data),
      },
    },
  });

  return { clinic: updatedClinic };
}
