import { z } from "zod";
import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { listAppointmentReminders } from "@/server/services/reminder.service";

export const dynamic = "force-dynamic";

const listRemindersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

/**
 * `GET /api/appointments/[appointmentId]/reminders`
 * Returns paginated reminders (newest first) and linked message events for a
 * clinic-scoped appointment.
 */
export const GET = withApiAuth<{ appointmentId: string }>(
  { permission: "appointments.reminders.read" },
  async ({ request, ctx, requestId, params }) => {
    const url = new URL(request.url);
    const query = listRemindersQuerySchema.parse({
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
    });

    const result = await listAppointmentReminders(ctx, params.appointmentId, query);

    return jsonResponse(result, { status: 200, requestId });
  }
);
