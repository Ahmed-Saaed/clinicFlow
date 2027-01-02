import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import {
  deleteSupplier,
  getSupplierById,
  updateSupplier,
} from "@/server/services/supplier.service";

export const dynamic = "force-dynamic";

type SupplierRouteParams = {
  supplierId: string;
};

/**
 * GET /api/suppliers/[supplierId]
 * Fetches a single clinic supplier.
 */
export const GET = withApiAuth<SupplierRouteParams>(
  { permission: "materials.read" },
  async ({ ctx, params, requestId }) => {
    const supplier = await getSupplierById(ctx, params.supplierId);
    return jsonResponse(supplier, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * PATCH /api/suppliers/[supplierId]
 * Updates supplier name, normalized phone, or notes.
 */
export const PATCH = withApiAuth<SupplierRouteParams>(
  { permission: "materials.write" },
  async ({ request, ctx, params, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const supplier = await updateSupplier(ctx, params.supplierId, rawBody);
    return jsonResponse(supplier, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * DELETE /api/suppliers/[supplierId]
 * Hard-deletes a supplier only when it has zero price observations.
 */
export const DELETE = withApiAuth<SupplierRouteParams>(
  { permission: "materials.write" },
  async ({ ctx, params, requestId }) => {
    const result = await deleteSupplier(ctx, params.supplierId);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
