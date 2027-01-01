import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import {
  listMeasurementMessageLog,
  measurementMessageLogQuerySchema,
} from "@/server/services/measurement.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/measurement/message-log`
 * Returns paginated clinic-scoped WhatsApp message events over a validated
 * Cairo date range with optional doctor, direction, and event type filters.
 */
export const GET = withApiAuth(
  { permission: "appointments.reminders.read" },
  async ({ request, ctx, requestId }) => {
    const searchParams = Object.fromEntries(
      new URL(request.url).searchParams.entries()
    );
    const query = measurementMessageLogQuerySchema.parse(searchParams);
    const result = await listMeasurementMessageLog(ctx, query);
    return jsonResponse(result, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
