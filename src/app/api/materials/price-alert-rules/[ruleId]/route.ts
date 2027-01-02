import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { deletePriceAlertRule } from "@/server/services/price-alert-rule.service";

export const dynamic = "force-dynamic";

type PriceAlertRuleRouteParams = { ruleId: string };

/**
 * `DELETE /api/materials/price-alert-rules/[ruleId]`
 * Deletes a clinic price-change alert rule. Requires `materials.alerts.manage`.
 */
export const DELETE = withApiAuth<PriceAlertRuleRouteParams>(
  { permission: "materials.alerts.manage" },
  async ({ ctx, params, requestId }) => {
    const data = await deletePriceAlertRule(ctx, params.ruleId);
    return jsonResponse(data, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
