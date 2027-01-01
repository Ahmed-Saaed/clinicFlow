import { z } from "zod";
import type { ClinicRole } from "@/server/db/tenant";

/**
 * Canonical ClinicFlow permission catalog (Spec 0004).
 *
 * All permissions use dot notation and are enforced on the server via
 * `requirePermission()` and `withApiAuth()`. UI navigation filtering uses
 * the same strings for presentation only, never as an authorization boundary.
 */
export const PERMISSIONS = [
  // Patients and appointments
  "patients.read",
  "patients.write",
  "appointments.read",
  "appointments.write",
  "appointments.reminders.read",
  "appointments.reminders.send",

  // Materials, stock, and supplier prices
  "materials.read",
  "materials.write",
  "materials.price.read",
  "materials.price.write",
  "materials.alerts.manage",

  // Notifications
  "notifications.read",
  "notifications.manage",

  // Insurance pre-approvals
  "approvals.read",
  "approvals.write",
  "approvals.chase",
  "insurers.manage",

  // Workspace and governance
  "clinic.settings.read",
  "clinic.settings.write",
  "staff.read",
  "staff.manage",
  "audit.read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Zod validator for individual permission strings in API payloads.
 */
export const permissionSchema = z.enum(PERMISSIONS);

const PERMISSION_SET = new Set<string>(PERMISSIONS);

/**
 * Type guard checking whether an arbitrary string is a valid canonical permission.
 */
export function isValidPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value);
}

/**
 * Default permission grants by clinic role.
 *
 * - `OWNER` and `OPERATOR` receive all clinic permissions by default.
 * - `DESK` receives operational patient, appointment, reminder, notification read,
 *   and insurance approval permissions by default. Sensitive permissions
 *   (`materials.price.*`, `clinic.settings.write`, `staff.manage`, `audit.read`)
 *   are OFF by default unless explicitly granted on `ClinicMembership.permissions`.
 */
export const ROLE_DEFAULT_PERMISSIONS: Readonly<
  Record<ClinicRole, readonly Permission[]>
> = {
  OWNER: PERMISSIONS,
  OPERATOR: PERMISSIONS,
  DESK: [
    "patients.read",
    "patients.write",
    "appointments.read",
    "appointments.write",
    "appointments.reminders.read",
    "appointments.reminders.send",
    "notifications.read",
    "approvals.read",
    "approvals.write",
    "approvals.chase",
  ],
};

/**
 * Extra permissions that an Owner can explicitly grant to a Desk staff member
 * on top of their default Desk permissions.
 */
export const GRANTABLE_DESK_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter(
  (permission) => !ROLE_DEFAULT_PERMISSIONS.DESK.includes(permission)
);

/**
 * Computes a staff member's effective permissions at read time as the union of
 * their role defaults and any valid explicit grants stored on `ClinicMembership.permissions`.
 */
export function resolveEffectivePermissions(
  role: ClinicRole,
  extraPermissions: readonly string[] = []
): ReadonlySet<Permission> {
  const effective = new Set<Permission>(ROLE_DEFAULT_PERMISSIONS[role]);

  for (const candidate of extraPermissions) {
    if (isValidPermission(candidate)) {
      effective.add(candidate);
    }
  }

  return effective;
}

/**
 * Checks whether an authenticated context holds a given canonical permission.
 */
export function hasPermission(
  ctx: { effectivePermissions: ReadonlySet<Permission> },
  permission: Permission
): boolean {
  return ctx.effectivePermissions.has(permission);
}
