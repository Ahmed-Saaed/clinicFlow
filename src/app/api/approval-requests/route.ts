import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  createApprovalRequest,
  listApprovalRequests,
} from "@/server/services/approval.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/approval-requests`
 * Lists clinic insurance pre-approval requests with read-time `hoursWaiting`,
 * status/insurer/search filters, and pagination.
 */
export const GET = withApiAuth(
  { permission: "approvals.read" },
  async ({ request, ctx, requestId }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const result = await listApprovalRequests(ctx, query);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * `POST /api/approval-requests`
 * Creates a new administrative insurance pre-approval request.
 * Rejects any unexpected clinical fields via strict schema validation.
 */
export const POST = withApiAuth(
  { permission: "approvals.write" },
  async ({ request, ctx, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const approval = await createApprovalRequest(ctx, rawBody);
    return jsonResponse(approval, {
      status: 201,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
