import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { markNotificationRead } from "@/server/services/notification.service";

export const dynamic = "force-dynamic";

type NotificationRouteParams = {
  notificationId: string;
};

/**
 * POST /api/notifications/[notificationId]/read
 * Marks the signed-in user's notification as read.
 */
export const POST = withApiAuth<NotificationRouteParams>(
  { permission: "notifications.read" },
  async ({ ctx, params, requestId }) => {
    const updated = await markNotificationRead(ctx, params.notificationId);
    return jsonResponse(updated, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
