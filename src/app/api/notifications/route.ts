import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { listNotifications } from "@/server/services/notification.service";

export const dynamic = "force-dynamic";

/**
 * GET /api/notifications
 * Lists paginated clinic-scoped notifications for the signed-in user along
 * with unread and open low-stock badge counts.
 */
export const GET = withApiAuth(
  { permission: "notifications.read" },
  async ({ request, ctx, requestId }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const result = await listNotifications(ctx, query);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
