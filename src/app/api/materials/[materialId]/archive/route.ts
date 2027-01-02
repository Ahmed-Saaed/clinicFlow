import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { archiveMaterial } from "@/server/services/material.service";

export const dynamic = "force-dynamic";

type MaterialRouteParams = {
  materialId: string;
};

/**
 * POST /api/materials/[materialId]/archive
 * Archives a material and resolves its open low-stock notifications.
 */
export const POST = withApiAuth<MaterialRouteParams>(
  { permission: "materials.write" },
  async ({ ctx, params, requestId }) => {
    const material = await archiveMaterial(ctx, params.materialId);
    return jsonResponse(material, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
