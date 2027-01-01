"use client";

import { createAuthClient } from "better-auth/react";

/**
 * Browser-side Better Auth client used by ClinicFlow sign-in and sign-out flows.
 *
 * Uses same-origin `/api/auth` automatically so cookies stay first-party in
 * local development, Vercel preview URLs, and production.
 */
export const authClient = createAuthClient({
  basePath: "/api/auth",
});
