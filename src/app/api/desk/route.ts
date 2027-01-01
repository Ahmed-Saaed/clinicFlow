import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { getDeskQuerySchema, getDeskView } from "@/server/services/desk.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/desk`
 * Returns the live Reception Desk payload for `today` or `tomorrow` in Cairo
 * time, including daily summary counters, filtered paginated appointments, and
 * the first page of open needs attention items.
 */
export const GET = withApiAuth(
  { permissions: ["appointments.read", "appointments.reminders.read"] },
  async ({ request, ctx, requestId }) => {
    const searchParams = Object.fromEntries(
      new URL(request.url).searchParams.entries()
    );
    const query = getDeskQuerySchema.parse(searchParams);
    const result = await getDeskView(ctx, query);
    return jsonResponse(result, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
