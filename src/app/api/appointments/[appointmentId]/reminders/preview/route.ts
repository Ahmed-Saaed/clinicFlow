import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { previewAppointmentReminder } from "@/server/services/reminder.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/appointments/[appointmentId]/reminders/preview`
 * Returns the exact localized template wording, quick-reply buttons, and
 * patient eligibility for an appointment without sending a WhatsApp message.
 */
export const GET = withApiAuth<{ appointmentId: string }>(
  { permission: "appointments.reminders.read" },
  async ({ ctx, requestId, params }) => {
    const preview = await previewAppointmentReminder(ctx, params.appointmentId);
    return jsonResponse(preview, { status: 200, requestId });
  }
);
