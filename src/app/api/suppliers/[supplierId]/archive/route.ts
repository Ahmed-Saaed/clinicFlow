import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { archiveSupplier } from "@/server/services/supplier.service";

export const dynamic = "force-dynamic";

type SupplierRouteParams = {
  supplierId: string;
};

/**
 * POST /api/suppliers/[supplierId]/archive
 * Archives a clinic supplier.
 */
export const POST = withApiAuth<SupplierRouteParams>(
  { permission: "materials.write" },
  async ({ ctx, params, requestId }) => {
    const supplier = await archiveSupplier(ctx, params.supplierId);
    return jsonResponse(supplier, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
