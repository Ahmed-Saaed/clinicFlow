import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { acknowledgeNotification } from "@/server/services/notification.service";

export const dynamic = "force-dynamic";

type NotificationRouteParams = {
  notificationId: string;
};

/**
 * POST /api/notifications/[notificationId]/acknowledge
 * Atomically acknowledges all OPEN notifications for the same alert cycle
 * (requires `materials.alerts.manage` or `notifications.manage`).
 */
export const POST = withApiAuth<NotificationRouteParams>(
  {},
  async ({ ctx, params, requestId }) => {
    const result = await acknowledgeNotification(ctx, params.notificationId);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
