import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  deleteMaterial,
  getMaterialById,
  updateMaterial,
} from "@/server/services/material.service";

export const dynamic = "force-dynamic";

type MaterialRouteParams = {
  materialId: string;
};

/**
 * GET /api/materials/[materialId]
 * Returns a single clinic material with computed threshold and alert counts.
 */
export const GET = withApiAuth<MaterialRouteParams>(
  { permission: "materials.read" },
  async ({ ctx, params, requestId }) => {
    const material = await getMaterialById(ctx, params.materialId);
    return jsonResponse(material, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * PATCH /api/materials/[materialId]
 * Updates material metadata (never `onHandQuantity`) and evaluates threshold
 * crossings or recoveries atomically.
 */
export const PATCH = withApiAuth<MaterialRouteParams>(
  { permission: "materials.write" },
  async ({ request, ctx, params, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const material = await updateMaterial(ctx, params.materialId, rawBody);
    return jsonResponse(material, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * DELETE /api/materials/[materialId]
 * Hard-deletes a material only if it has zero stock/price history.
 */
export const DELETE = withApiAuth<MaterialRouteParams>(
  { permission: "materials.write" },
  async ({ ctx, params, requestId }) => {
    const result = await deleteMaterial(ctx, params.materialId);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
