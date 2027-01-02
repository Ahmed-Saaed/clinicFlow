import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  listMaterialPriceHistory,
  recordPriceObservation,
} from "@/server/services/price-observation.service";

export const dynamic = "force-dynamic";

type MaterialPricesRouteParams = { materialId: string };

/**
 * `GET /api/materials/[materialId]/prices`
 * Returns chronological supplier price observations (newest first) and the
 * latest observation per `(supplier, currency)` with mandatory observed date
 * and source metadata. Requires `materials.price.read`.
 */
export const GET = withApiAuth<MaterialPricesRouteParams>(
  { permission: "materials.price.read" },
  async ({ request, ctx, params, requestId }) => {
    const queryObj = Object.fromEntries(new URL(request.url).searchParams.entries());
    const data = await listMaterialPriceHistory(ctx, params.materialId, queryObj);
    return jsonResponse(data, {
      status: 200,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * `POST /api/materials/[materialId]/prices`
 * Appends a supplier price observation in integer minor units, compares it
 * strictly within `(clinic, material, supplier, currency)`, and raises
 * deduplicated `PRICE_CHANGE` alerts when the effective rule threshold is met.
 * Requires `materials.price.write`.
 */
export const POST = withApiAuth<MaterialPricesRouteParams>(
  { permission: "materials.price.write" },
  async ({ request, ctx, params, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const data = await recordPriceObservation(ctx, params.materialId, rawBody);
    return jsonResponse(data, {
      status: data.deduplicated ? 200 : 201,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
