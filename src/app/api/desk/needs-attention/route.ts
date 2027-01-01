import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import {
  listNeedsAttention,
  listNeedsAttentionQuerySchema,
} from "@/server/services/desk.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/desk/needs-attention`
 * Returns clinic-scoped message events that require desk follow-up, with an
 * optional 7-day resolved history toggle.
 */
export const GET = withApiAuth(
  { permission: "appointments.reminders.read" },
  async ({ request, ctx, requestId }) => {
    const searchParams = Object.fromEntries(
      new URL(request.url).searchParams.entries()
    );
    const query = listNeedsAttentionQuerySchema.parse(searchParams);
    const result = await listNeedsAttention(ctx, query);
    return jsonResponse(result, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
