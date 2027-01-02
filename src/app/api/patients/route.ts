import { z } from "zod";
import { withApiAuth } from "@/server/auth/session";
import { getTenantDb } from "@/server/db/tenant";
import { jsonResponse } from "@/server/lib/http";

export const dynamic = "force-dynamic";

const listPatientsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

/**
 * `GET /api/patients`
 * Clinic-scoped administrative patient lookup for operational selectors
 * (for example, linking a patient to an insurance pre-approval request).
 */
export const GET = withApiAuth(
  { permission: "patients.read" },
  async ({ request, ctx, requestId }) => {
    const query = listPatientsQuerySchema.parse(
      Object.fromEntries(new URL(request.url).searchParams.entries())
    );
    const db = getTenantDb(ctx);

    const where = {
      archivedAt: null,
      anonymizedAt: null,
      ...(query.q
        ? {
            OR: [
              { fullName: { contains: query.q, mode: "insensitive" as const } },
              { phoneE164: { contains: query.q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    };

    const [totalCount, rows] = await Promise.all([
      db.patient.count({ where }),
      db.patient.findMany({
        where,
        select: {
          id: true,
          fullName: true,
          phoneE164: true,
          preferredLocale: true,
        },
        orderBy: [{ fullName: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return jsonResponse(
      {
        items: rows,
        pagination: {
          page: query.page,
          pageSize: query.pageSize,
          totalCount,
          totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)),
        },
      },
      {
        requestId,
        headers: { "cache-control": "no-store" },
      }
    );
  }
);
