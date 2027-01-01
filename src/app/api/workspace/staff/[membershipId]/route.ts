import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  updateClinicStaff,
  updateStaffSchema,
} from "@/server/services/workspace.service";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/workspace/staff/[membershipId]
 *
 * Updates a clinic staff member's role, explicit permissions, or active status.
 * Requires `staff.manage` permission and enforces last-Owner and self-deactivation guards.
 */
export const PATCH = withApiAuth<{ membershipId: string }>(
  { permission: "staff.manage" },
  async ({ request, ctx, requestId, params }) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const parsed = updateStaffSchema.parse(body);
    const result = await updateClinicStaff(ctx, params.membershipId, parsed);

    return jsonResponse(result, {
      status: 200,
      requestId,
    });
  }
);
