import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  createOrAttachClinicStaff,
  createStaffSchema,
  listClinicStaff,
  listStaffQuerySchema,
} from "@/server/services/workspace.service";

export const dynamic = "force-dynamic";

/**
 * GET /api/workspace/staff
 *
 * Lists staff memberships in the caller's active clinic with cursor pagination.
 * Requires `staff.read` permission.
 */
export const GET = withApiAuth(
  { permission: "staff.read" },
  async ({ request, ctx, requestId }) => {
    const url = new URL(request.url);
    const query = listStaffQuerySchema.parse({
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      includeInactive: url.searchParams.get("includeInactive") ?? undefined,
    });

    const result = await listClinicStaff(ctx, query);
    return jsonResponse(result, {
      status: 200,
      requestId,
    });
  }
);

/**
 * POST /api/workspace/staff
 *
 * Creates a new clinic staff member (or attaches an existing user) in the
 * caller's active clinic. Requires `staff.manage` permission.
 */
export const POST = withApiAuth(
  { permission: "staff.manage" },
  async ({ request, ctx, requestId }) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const parsed = createStaffSchema.parse(body);
    const result = await createOrAttachClinicStaff(ctx, parsed);

    return jsonResponse(result, {
      status: 201,
      requestId,
    });
  }
);
