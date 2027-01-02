import { inngest } from "@/server/inngest/client";
import { runDailyApprovalChaseJob } from "@/server/services/approval.service";

/**
 * Daily Cairo insurance pre-approval chase job (`08:30 Africa/Cairo`).
 * Generates at most one `ApprovalChaseTask` per overdue open approval per day
 * and one daily overdue summary notification per eligible staff member.
 */
export const dailyApprovalChaseFunction = inngest.createFunction(
  {
    id: "daily-approval-chase",
    triggers: [{ cron: "TZ=Africa/Cairo 30 8 * * *" }],
  },
  async ({ step }) => {
    return step.run("run-daily-approval-chase", async () => {
      return runDailyApprovalChaseJob();
    });
  }
);
