import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth/auth";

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
 */
export async function POST(request: Request): Promise<Response> {
  const handlers = toNextJsHandler(getAuth());
  return handlers.POST(request);
}
