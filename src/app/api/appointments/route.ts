import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  createAppointment,
  createAppointmentSchema,
  listAppointments,
  listAppointmentsQuerySchema,
} from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/appointments`
 * Lists appointments for the active clinic workspace with Cairo calendar date,
 * status, doctor, search, and cursor pagination parameters.
 */
export const GET = withApiAuth(
  { permission: "appointments.read" },
  async ({ request, ctx, requestId }) => {
    const searchParams = Object.fromEntries(
      new URL(request.url).searchParams.entries()
    );
    const query = listAppointmentsQuerySchema.parse(searchParams);
    const result = await listAppointments(ctx, query);
    return jsonResponse(result, { status: 200, requestId });
  }
);

/**
 * `POST /api/appointments`
 * Creates a single manual appointment for the active clinic workspace.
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

    const input = createAppointmentSchema.parse(rawBody);
    const appointment = await createAppointment(ctx, input);
    return jsonResponse({ appointment }, { status: 201, requestId });
  }
);
