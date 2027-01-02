import { withApiAuth } from "@/server/auth/session";
import { jsonResponse } from "@/server/lib/http";
import { restoreMaterial } from "@/server/services/material.service";

export const dynamic = "force-dynamic";

type MaterialRouteParams = {
  materialId: string;
};

/**
 * POST /api/materials/[materialId]/restore
 * Restores an archived material if its name does not conflict with an active item.
 */
export const POST = withApiAuth<MaterialRouteParams>(
  { permission: "materials.write" },
  async ({ ctx, params, requestId }) => {
    const material = await restoreMaterial(ctx, params.materialId);
    return jsonResponse(material, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
