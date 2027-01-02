import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import { recordApprovalChase } from "@/server/services/approval.service";

export const dynamic = "force-dynamic";

/**
 * `POST /api/approval-requests/[approvalId]/chase`
 * Records or updates today's chase task for an open approval request
 * (idempotent per clinic local day).
 */
export const POST = withApiAuth<{ approvalId: string }>(
  { permission: "approvals.chase" },
  async ({ request, ctx, params, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const result = await recordApprovalChase(ctx, params.approvalId, rawBody);
    return jsonResponse(result, {
      status: result.created ? 201 : 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
