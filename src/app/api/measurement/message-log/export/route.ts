import { NextResponse } from "next/server";
import { withApiAuth } from "@/server/auth/session";
import {
  exportMeasurementMessageLogCsv,
  measurementExportQuerySchema,
} from "@/server/services/measurement.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/measurement/message-log/export`
 * Streams an Excel-safe UTF-8 BOM CRLF CSV export of filtered clinic message
 * events for authorized owners, operators, or auditors (`audit.read`).
 */
export const GET = withApiAuth(
  { permission: "appointments.reminders.read" },
  async ({ request, ctx, requestId }) => {
    const searchParams = Object.fromEntries(
      new URL(request.url).searchParams.entries()
    );
    const query = measurementExportQuerySchema.parse(searchParams);
    const result = await exportMeasurementMessageLogCsv(ctx, query);

    return new NextResponse(result.csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${result.filename}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-request-id": requestId,
      },
    });
  }
);
