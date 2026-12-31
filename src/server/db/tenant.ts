/**
 * Shared clinic tenant context contract.
 *
 * Every clinic-owned query and service call in ClinicFlow must receive its
 * `clinicId` from verified server-side session membership, never from a
 * client request body, query parameter, or header.
 *
 * Feature 5 (Authentication & clinic workspace) will populate this context
 * from Better Auth sessions and ClinicMembership records.
 */
export type ClinicRole = "OWNER" | "DESK" | "OPERATOR";

export interface TenantContext {
  clinicId: string;
  userId: string;
  role: ClinicRole;
}
