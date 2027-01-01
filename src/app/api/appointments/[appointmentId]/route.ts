import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  updateAppointment,
  updateAppointmentSchema,
} from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

/**
 * `PATCH /api/appointments/[appointmentId]`
 * Updates, reschedules, cancels, or changes the status of an appointment in the active clinic.
 */
export const PATCH = withApiAuth<{ appointmentId: string }>(
  { permission: "appointments.write" },
  async ({ request, ctx, requestId, params }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const input = updateAppointmentSchema.parse(rawBody);
    const appointment = await updateAppointment(ctx, params.appointmentId, input);
    return jsonResponse({ appointment }, { status: 200, requestId });
  }
);
