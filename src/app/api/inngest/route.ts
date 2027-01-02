import { serve } from "inngest/next";
import { inngest } from "@/server/inngest/client";
import { demoResetSandboxFunction } from "@/server/inngest/functions/demo-reset";
import {
  remindersCronFunction,
  remindersSendFunction,
} from "@/server/inngest/functions/reminders";
import {
  lowStockEscalationAndDigestFunction,
  stockProjectionDriftCheckFunction,
} from "@/server/inngest/functions/stock-jobs";

export const dynamic = "force-dynamic";

/**
 * `GET`, `POST`, `PUT /api/inngest`
 * Registers ClinicFlow's scheduled reminder cron, send worker, nightly demo
 * sandbox reset cron, nightly stock drift check, and daily low-stock escalation
 * and digest jobs with Inngest.
 */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    remindersCronFunction,
    remindersSendFunction,
    demoResetSandboxFunction,
    stockProjectionDriftCheckFunction,
    lowStockEscalationAndDigestFunction,
  ],
});
