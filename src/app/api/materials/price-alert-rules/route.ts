import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  listPriceAlertRules,
  upsertPriceAlertRule,
} from "@/server/services/price-alert-rule.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/materials/price-alert-rules`
 * Lists the clinic's default price-change alert rule and any per-material
 * override rules. Requires `materials.price.read`.
 */
export const GET = withApiAuth(
  { permission: "materials.price.read" },
  async ({ ctx, requestId }) => {
    const data = await listPriceAlertRules(ctx);
    return jsonResponse(data, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * `PUT /api/materials/price-alert-rules`
 * Creates or updates the clinic default rule (`materialId: null`) or a
 * per-material override rule. Requires `materials.alerts.manage`.
 */
export const PUT = withApiAuth(
  { permission: "materials.alerts.manage" },
  async ({ request, ctx, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const data = await upsertPriceAlertRule(ctx, rawBody);
    return jsonResponse(data, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
