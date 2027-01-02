import { withApiAuth } from "@/server/auth/session";
import { ValidationError } from "@/server/lib/errors";
import { jsonResponse } from "@/server/lib/http";
import { createSupplier, listSuppliers } from "@/server/services/supplier.service";

export const dynamic = "force-dynamic";

/**
 * GET /api/suppliers
 * Lists clinic-scoped suppliers with search, archive toggle, and pagination.
 */
export const GET = withApiAuth(
  { permission: "materials.read" },
  async ({ request, ctx, requestId }) => {
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const result = await listSuppliers(ctx, query);
    return jsonResponse(result, {
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);

/**
 * POST /api/suppliers
 * Creates a new clinic supplier with normalized E.164 phone number.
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

    const supplier = await createSupplier(ctx, rawBody);
    return jsonResponse(supplier, {
      status: 201,
      requestId,
      headers: { "cache-control": "no-store" },
    });
  }
);
