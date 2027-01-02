import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { restoreSupplier } from "@/server/services/supplier.service";

export const dynamic = "force-dynamic";

type SupplierRouteParams = {
  supplierId: string;
};

/**
 * POST /api/suppliers/[supplierId]/restore
 * Restores an archived clinic supplier if its name is not already taken.
 */
export const POST = withApiAuth<SupplierRouteParams>(
  { permission: "materials.write" },
  async ({ ctx, params, requestId }) => {
    const supplier = await restoreSupplier(ctx, params.supplierId);
    return jsonResponse(supplier, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
