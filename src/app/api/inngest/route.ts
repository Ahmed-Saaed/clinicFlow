import { serve } from "inngest/next";
import { inngest } from "@/server/inngest/client";
import { demoResetSandboxFunction } from "@/server/inngest/functions/demo-reset";
import {
  remindersCronFunction,
  remindersSendFunction,
} from "@/server/inngest/functions/reminders";

export const dynamic = "force-dynamic";

/**
 * `GET`, `POST`, `PUT /api/inngest`
 * Registers ClinicFlow's scheduled reminder cron, send worker, and nightly
 * demo sandbox reset cron with Inngest.
 */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [remindersCronFunction, remindersSendFunction, demoResetSandboxFunction],
});
