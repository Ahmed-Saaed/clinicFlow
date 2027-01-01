import { serve } from "inngest/next";
import { inngest } from "@/server/inngest/client";
import {
  remindersCronFunction,
  remindersSendFunction,
} from "@/server/inngest/functions/reminders";

export const dynamic = "force-dynamic";

/**
 * `GET`, `POST`, `PUT /api/inngest`
 * Registers ClinicFlow's scheduled reminder cron and send worker with Inngest.
 */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [remindersCronFunction, remindersSendFunction],
});
