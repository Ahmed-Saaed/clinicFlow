import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import { createInsurer, listInsurers } from "@/server/services/insurer.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/insurers`
 * Lists clinic insurers with search, active toggle, open approval counts, and pagination.
 */
export const GET = withApiAuth(
  { permission: "approvals.read" },
  async ({ request, ctx, requestId }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const result = await listInsurers(ctx, query);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * `POST /api/insurers`
 * Creates a clinic insurer with contact channel, optional portal URL, and default turnaround SLA.
 */
export const POST = withApiAuth(
  { permission: "insurers.manage" },
  async ({ request, ctx, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const insurer = await createInsurer(ctx, rawBody);
    return jsonResponse(insurer, {
      status: 201,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
