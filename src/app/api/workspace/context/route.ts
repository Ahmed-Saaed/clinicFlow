import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { formatWorkspaceContext } from "@/server/services/workspace.service";

export const dynamic = "force-dynamic";

/**
 * GET /api/workspace/context
 *
 * Returns the signed-in user's profile, active clinic workspace, effective
 * permissions, and list of active clinics they can switch between.
 */
export const GET = withApiAuth({}, async ({ ctx, requestId }) => {
  return jsonResponse(formatWorkspaceContext(ctx), {
    status: 200,
    requestId,
  });
});
