import { NextResponse } from "next/server";
import { DEMO_IDS } from "../../../../../prisma/seed";
import { withApiAuth } from "@/server/auth/session";
import { ForbiddenError } from "@/server/lib/errors";
import {
  assertDemoSandboxEnabled,
  enforceDemoRateLimit,
  isCanonicalDemoUser,
  resetDemoClinicData,
} from "@/server/services/demo.service";

export const dynamic = "force-dynamic";

/**
 * `POST /api/demo/reset`
 *
 * Atomically resets visitor edits inside `DEMO_IDS.clinic` back to the clean
 * Today/Tomorrow Cairo baseline. Restricted to active canonical demo sessions
 * and globally throttled to 1 reset per 5 minutes (`429` with `Retry-After`).
 */
export const POST = withApiAuth({}, async ({ ctx }) => {
  assertDemoSandboxEnabled();

  if (
    !ctx.activeClinic.isDemo ||
    ctx.clinicId !== DEMO_IDS.clinic ||
    !isCanonicalDemoUser(ctx.userId)
  ) {
    throw new ForbiddenError(
      "Demo reset is only available inside the interactive demo sandbox."
    );
  }

  await enforceDemoRateLimit({
    key: "demo:reset:global",
    windowSeconds: 300,
    maxRequests: 1,
    message: "The demo sandbox was recently reset. Please try again in a few minutes.",
  });

  const result = await resetDemoClinicData({
    actorUserId: ctx.userId,
    actorSource: "MANUAL",
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
});
