import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  createDoctor,
  createDoctorSchema,
  listDoctors,
} from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/doctors`
 * Lists active doctors in the authenticated clinic workspace.
 */
export const GET = withApiAuth(
  { permission: "appointments.read" },
  async ({ ctx, requestId }) => {
    const doctors = await listDoctors(ctx);
    return jsonResponse({ doctors }, { status: 200, requestId });
  }
);

/**
 * `POST /api/doctors`
 * Adds a doctor to the authenticated clinic workspace directory.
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

    const input = createDoctorSchema.parse(rawBody);
    const doctor = await createDoctor(ctx, input);
    return jsonResponse({ doctor }, { status: 201, requestId });
  }
);
