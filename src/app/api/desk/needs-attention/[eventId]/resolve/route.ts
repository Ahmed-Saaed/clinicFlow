import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import {
  resolveAttentionParamsSchema,
  resolveNeedsAttention,
} from "@/server/services/desk.service";

export const dynamic = "force-dynamic";

/**
 * `POST /api/desk/needs-attention/[eventId]/resolve`
 * Atomically resolves a flagged needs-attention message event for the active
 * clinic and records a single zero-PII audit log entry.
 */
export const POST = withApiAuth<{ eventId: string }>(
  { permission: "appointments.write" },
  async ({ ctx, requestId, params }) => {
    const { eventId } = resolveAttentionParamsSchema.parse(params);
    const result = await resolveNeedsAttention(ctx, eventId);
    return jsonResponse(result, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
