import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { generateDailyChaseTasksForClinic } from "@/server/services/approval.service";

export const dynamic = "force-dynamic";

/**
 * `POST /api/approval-requests/chase-list/run`
 * Triggers idempotent generation of today's chase tasks for all overdue open
 * approvals in the active clinic. Running it twice in one day creates at most
 * one chase task per approval.
 */
export const POST = withApiAuth(
  { permission: "approvals.chase" },
  async ({ ctx, requestId }) => {
    const result = await generateDailyChaseTasksForClinic(
      ctx.clinicId,
      ctx.activeClinic.timezone,
      {
        actorUserId: ctx.userId,
        actorSource: "MANUAL",
      }
    );
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
