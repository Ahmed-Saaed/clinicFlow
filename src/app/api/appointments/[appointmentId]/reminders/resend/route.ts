import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { manualResendAppointmentReminder } from "@/server/services/reminder.service";

export const dynamic = "force-dynamic";

/**
 * `POST /api/appointments/[appointmentId]/reminders/resend`
 * Synchronously dispatches a manual WhatsApp reminder resend for an open future
 * appointment, enforcing eligibility, an atomic 1-hour per-appointment cooldown
 * (`429` with `Retry-After`), and zero-PII audit logging.
 */
export const POST = withApiAuth<{ appointmentId: string }>(
  { permission: "appointments.reminders.send" },
  async ({ ctx, requestId, params }) => {
    const result = await manualResendAppointmentReminder(ctx, params.appointmentId);
    return jsonResponse(result, { status: 201, requestId });
  }
);
