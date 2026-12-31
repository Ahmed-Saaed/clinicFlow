import { checkDatabaseHealth } from "@/server/db/prisma";
import { getOrCreateRequestId, jsonResponse } from "@/server/lib/http";
import { createRequestLogger } from "@/server/lib/logger";
import { toIsoUtc } from "@/server/lib/time";

// Never cache health responses so load balancers and monitors see live status.
export const dynamic = "force-dynamic";

const HEALTH_CHECK_TIMEOUT_MS = 5000;

interface HealthResponseBody {
  status: "ok" | "degraded";
  checks: {
    app: "ok";
    db: "ok" | "error";
  };
  timestamp: string;
}

/**
 * GET /api/health
 *
 * Verifies the web application is serving requests and can run `SELECT 1`
 * against PostgreSQL within 5 seconds (enough to absorb Neon cold starts).
 *
 * Returns HTTP 200 when both app and database are healthy, or HTTP 503 when
 * the database is unreachable. Raw database errors are logged safely on the
 * server and never returned in the HTTP response.
 */
export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request);
  const reqLogger = createRequestLogger(requestId);
  const timestamp = toIsoUtc();

  try {
    await checkDatabaseHealth(HEALTH_CHECK_TIMEOUT_MS);

    const body: HealthResponseBody = {
      status: "ok",
      checks: {
        app: "ok",
        db: "ok",
      },
      timestamp,
    };

    return jsonResponse(body, {
      status: 200,
      requestId,
      headers: {
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    // Log safely via Pino's redacted serializer; never expose details to caller.
    reqLogger.warn({ err }, "Database health check failed");

    const body: HealthResponseBody = {
      status: "degraded",
      checks: {
        app: "ok",
        db: "error",
      },
      timestamp,
    };

    return jsonResponse(body, {
      status: 503,
      requestId,
      headers: {
        "cache-control": "no-store",
      },
    });
  }
}
