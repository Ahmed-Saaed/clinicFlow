import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { getChaseListAndSummary } from "@/server/services/approval.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/approval-requests/chase-list`
 * Returns overdue open approvals sorted by longest wait first alongside the
 * daily summary grouped by insurer computed from the exact same timestamp.
 */
export const GET = withApiAuth(
  { permission: "approvals.read" },
  async ({ request, ctx, requestId }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const result = await getChaseListAndSummary(ctx, query);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
