import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import { getInsurerById, updateInsurer } from "@/server/services/insurer.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/insurers/[insurerId]`
 * Fetches a single clinic insurer.
 */
export const GET = withApiAuth<{ insurerId: string }>(
  { permission: "approvals.read" },
  async ({ ctx, params, requestId }) => {
    const insurer = await getInsurerById(ctx, params.insurerId);
    return jsonResponse(insurer, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * `PATCH /api/insurers/[insurerId]`
 * Updates insurer contact details, turnaround SLA, or active status.
 */
export const PATCH = withApiAuth<{ insurerId: string }>(
  { permission: "insurers.manage" },
  async ({ request, ctx, params, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const insurer = await updateInsurer(ctx, params.insurerId, rawBody);
    return jsonResponse(insurer, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
