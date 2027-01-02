import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  getApprovalRequestById,
  updateApprovalRequest,
} from "@/server/services/approval.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/approval-requests/[approvalId]`
 * Fetches a single approval request with read-time wait metrics and chase history.
 */
export const GET = withApiAuth<{ approvalId: string }>(
  { permission: "approvals.read" },
  async ({ ctx, params, requestId }) => {
    const approval = await getApprovalRequestById(ctx, params.approvalId);
    return jsonResponse(approval, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * `PATCH /api/approval-requests/[approvalId]`
 * Updates operational metadata (service code, turnaround, reference, next chase time)
 * on an open approval request.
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

    const approval = await updateApprovalRequest(ctx, params.approvalId, rawBody);
    return jsonResponse(approval, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
