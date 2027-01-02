import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  listStockMovements,
  recordStockMovement,
} from "@/server/services/stock-ledger.service";

export const dynamic = "force-dynamic";

type MaterialRouteParams = {
  materialId: string;
};

/**
 * GET /api/materials/[materialId]/movements
 * Returns paginated append-only stock movements ordered newest first.
 */
export const GET = withApiAuth<MaterialRouteParams>(
  { permission: "materials.read" },
  async ({ request, ctx, params, requestId }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const result = await listStockMovements(ctx, params.materialId, query);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * POST /api/materials/[materialId]/movements
 * Appends an immutable stock movement inside a row-locked transaction.
 */
export const POST = withApiAuth<MaterialRouteParams>(
  { permission: "materials.write" },
  async ({ request, ctx, params, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const result = await recordStockMovement(ctx, params.materialId, rawBody);
    return jsonResponse(result, {
      status: 201,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
