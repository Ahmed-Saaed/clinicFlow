import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import { createMaterial, listMaterials } from "@/server/services/material.service";

export const dynamic = "force-dynamic";

/**
 * GET /api/materials
 * Lists clinic-scoped materials with search, category, low-stock, archive,
 * and pagination filters.
 */
export const GET = withApiAuth(
  { permission: "materials.read" },
  async ({ request, ctx, requestId }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const result = await listMaterials(ctx, query);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * POST /api/materials
 * Creates a new clinic material with initial `onHandQuantity = 0`.
 */
export const POST = withApiAuth(
  { permission: "materials.write" },
  async ({ request, ctx, requestId }) => {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new ValidationError("Request body must be valid JSON.");
    }

    const material = await createMaterial(ctx, rawBody);
    return jsonResponse(material, {
      status: 201,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
