import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import { closeApprovalRequest } from "@/server/services/approval.service";

export const dynamic = "force-dynamic";

/**
 * `PATCH /api/approval-requests/[approvalId]/close`
 * Closes an open approval request as `APPROVED`, `REJECTED`, or `ABANDONED`.
 * Requires a non-empty `closeReason` when closing as `REJECTED` or `ABANDONED`.
 */
export const PATCH = withApiAuth<{ approvalId: string }>(
  { permission: "approvals.write" },
  async ({ request, ctx, params, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const approval = await closeApprovalRequest(ctx, params.approvalId, rawBody);
    return jsonResponse(approval, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
