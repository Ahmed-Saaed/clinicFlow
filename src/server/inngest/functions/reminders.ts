import { NonRetriableError } from "inngest";
import { z } from "zod";
import { PermanentProviderError } from "@/server/integrations/whatsapp";
import { inngest } from "@/server/inngest/client";
import {
  dispatchScheduledReminder,
  prepareScheduledRemindersForHour,
} from "@/server/services/reminder.service";

const reminderSendEventDataSchema = z.object({
  clinicId: z.string().uuid(),
  reminderId: z.string().uuid(),
  appointmentId: z.string().uuid(),
});

/**
 * Hourly DST-aware `Africa/Cairo` cron job that selects eligible non-demo
 * clinics matching the current Cairo hour, creates idempotent `Reminder` rows
 * for tomorrow's `BOOKED` appointments, and fans out opaque ID events to
 * `reminders/send` (zero PII in Inngest event payloads).
 */
export const remindersCronFunction = inngest.createFunction(
  {
    id: "reminders-cron",
    name: "Hourly Cairo WhatsApp Reminder Planner",
    triggers: [{ cron: "TZ=Africa/Cairo 0 * * * *" }],
  },
  async ({ step }) => {
    const batch = await step.run("prepare-scheduled-reminders", async () => {
      return prepareScheduledRemindersForHour();
    });

    if (batch.eventsToDispatch.length > 0) {
      await step.sendEvent(
        "fan-out-reminder-sends",
        batch.eventsToDispatch.map((eventData) => ({
          name: "reminders/send",
          data: eventData,
        }))
      );
    }

    return {
      currentCairoHour: batch.currentCairoHour,
      clinicsProcessed: batch.clinicsProcessed,
      enqueued: batch.enqueued,
      duplicateSkipped: batch.duplicateSkipped,
      eligibilitySkipped: batch.eligibilitySkipped,
    };
  }
);

/**
 * Worker function for sending a single scheduled WhatsApp reminder.
 *
 * Configured with `retries: 2` (3 total attempts with exponential backoff).
 * Transient provider errors (`429`, `5xx`, timeout, network) are retried on
 * the same `Reminder` row; permanent `4xx` errors throw `NonRetriableError`
 * immediately after marking the reminder `FAILED` and notifying clinic staff.
 */
export const remindersSendFunction = inngest.createFunction(
  {
    id: "reminders-send",
    name: "Send Single WhatsApp Reminder",
    retries: 2,
    triggers: [{ event: "reminders/send" }],
  },
  async ({ event, attempt }) => {
    const parsed = reminderSendEventDataSchema.safeParse(event.data);
    if (!parsed.success) {
      throw new NonRetriableError(
        "Invalid reminders/send event payload (expected opaque UUIDs)."
      );
    }

    // With retries: 2, Inngest executes attempt indices 0, 1, and 2 (final).
    const isFinalAttempt = attempt >= 2;

    try {
      return await dispatchScheduledReminder({
        clinicId: parsed.data.clinicId,
        reminderId: parsed.data.reminderId,
        isFinalAttempt,
      });
    } catch (error) {
      if (error instanceof PermanentProviderError) {
        throw new NonRetriableError(error.message, { cause: error });
      }
      throw error;
    }
  }
);
