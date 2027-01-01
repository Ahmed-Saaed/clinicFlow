import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  importAppointmentsCsv,
  importAppointmentsCsvSchema,
} from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

/**
 * `POST /api/appointments/import`
 * Previews or commits a batch CSV import of clinic appointments with
 * E.164 phone normalization, tombstone checks, and duplicate protection.
 */
export const POST = withApiAuth(
  { permission: "appointments.write" },
  async ({ request, ctx, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const input = importAppointmentsCsvSchema.parse(rawBody);
    const result = await importAppointmentsCsv(ctx, input, requestId);
    return jsonResponse(result, {
      status: input.mode === "commit" ? 201 : 200,
      requestId,
    });
  }
);
