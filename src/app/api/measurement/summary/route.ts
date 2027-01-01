import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import {
  getMeasurementSummary,
  measurementSummaryQuerySchema,
} from "@/server/services/measurement.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/measurement/summary`
 * Computes read-time reminder reconciliation totals, delivery counts,
 * appointment outcomes, and a zero-filled daily breakdown over a Cairo date range.
 */
export const GET = withApiAuth(
  { permission: "appointments.reminders.read" },
  async ({ request, ctx, requestId }) => {
    const searchParams = Object.fromEntries(
      new URL(request.url).searchParams.entries()
    );
    const query = measurementSummaryQuerySchema.parse(searchParams);
    const result = await getMeasurementSummary(ctx, query);
    return jsonResponse(result, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
