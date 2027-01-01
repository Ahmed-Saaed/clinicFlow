import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  switchWorkspace,
  switchWorkspaceSchema,
} from "@/server/services/workspace.service";

export const dynamic = "force-dynamic";

/**
 * POST /api/workspace/switch
 *
 * Switches the active clinic workspace on the caller's PostgreSQL session
 * after verifying an active `ClinicMembership` in the target clinic.
 */
export const POST = withApiAuth({}, async ({ request, ctx, requestId }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ValidationError("Request body must be valid JSON.");
  }

  const parsed = switchWorkspaceSchema.parse(body);
  const updated = await switchWorkspace(ctx, parsed.clinicId);

  return jsonResponse(updated, {
    status: 200,
    requestId,
  });
});
