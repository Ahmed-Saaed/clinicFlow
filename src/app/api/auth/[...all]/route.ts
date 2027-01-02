import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth/auth";
import { getOptionalAuthContext } from "@/server/auth/session";
import { isCanonicalDemoUser } from "@/server/services/demo.service";

export const dynamic = "force-dynamic";

/**
 * Lazily delegates GET requests (for example `/api/auth/ok` and `/api/auth/get-session`)
 * to Better Auth so `next build` never evaluates auth secrets at module import time.
 */
export async function GET(request: Request): Promise<Response> {
  const handlers = toNextJsHandler(getAuth());
  return handlers.GET(request);
}

/**
 * Lazily delegates POST requests (for example `/api/auth/sign-in/email` and `/api/auth/sign-out`)
 * to Better Auth with CSRF, origin checks, and database-backed rate limiting enforced.
 *
 * Blocks password changes inside the interactive demo sandbox (`403 DEMO_ACTION_RESTRICTED`)
 * so visitors can never lock other visitors out of the canonical demo accounts.
 */
export async function POST(request: Request): Promise<Response> {
  const pathname = new URL(request.url).pathname;
  if (pathname.endsWith("/change-password")) {
    const ctx = await getOptionalAuthContext(request);
    if (ctx && (ctx.activeClinic.isDemo || isCanonicalDemoUser(ctx.userId))) {
      return NextResponse.json(
        {
          error: {
            code: "DEMO_ACTION_RESTRICTED",
            message: "Changing demo account passwords is restricted in the sandbox.",
            requestId: randomUUID(),
          },
        },
        {
          status: 403,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }
  }

  const handlers = toNextJsHandler(getAuth());
  return handlers.POST(request);
}
