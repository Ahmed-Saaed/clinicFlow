import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  updateClinicSettings,
  updateClinicSettingsSchema,
} from "@/server/services/workspace.service";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/workspace/settings
 *
 * Updates editable clinic workspace settings for the caller's active clinic.
 * Requires `clinic.settings.write` permission.
 */
export const PATCH = withApiAuth(
  { permission: "clinic.settings.write" },
  async ({ request, ctx, requestId }) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const parsed = updateClinicSettingsSchema.parse(body);
    const result = await updateClinicSettings(ctx, parsed);

    return jsonResponse(result, {
      status: 200,
      requestId,
    });
  }
);
