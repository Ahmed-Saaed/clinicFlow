import { Inngest } from "inngest";
import { getInngestEnv } from "@/server/lib/env";

/**
 * Shared Inngest client for ClinicFlow background workflows.
 *
 * Reads `INNGEST_EVENT_KEY` lazily when configured so `next build` passes
 * without live production secrets while production deployments fail loudly
 * if keys are missing.
 */
export const inngest = new Inngest({
  id: "clinicflow",
  eventKey: process.env.INNGEST_EVENT_KEY || undefined,
});

/**
 * Ensures Inngest production credentials are validated when handling requests.
 */
export function assertInngestConfigured(): void {
  getInngestEnv();
}
