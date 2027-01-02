import { inngest } from "@/server/inngest/client";
import {
  runDailyLowStockDigestJob,
  runLowStockEscalationJob,
} from "@/server/services/notification.service";
import { runStockProjectionDriftCheck } from "@/server/services/stock-ledger.service";

/**
 * Nightly Cairo integrity job (`03:00 Africa/Cairo`).
 * Verifies that every material's projected `onHandQuantity` matches the sum of
 * its immutable `StockMovement` rows with zero drift.
 */
export const stockProjectionDriftCheckFunction = inngest.createFunction(
  {
    id: "stock-projection-drift-check",
    triggers: [{ cron: "TZ=Africa/Cairo 0 3 * * *" }],
  },
  async ({ step }) => {
    return step.run("check-stock-projection-drift", async () => {
      return runStockProjectionDriftCheck();
    });
  }
);

/**
 * Daily Cairo alert job (`08:00 Africa/Cairo`).
 * Runs two idempotent steps:
 * 1. One-time 7-day escalation for unacknowledged OPEN `LOW_STOCK` alerts.
 * 2. One daily below-threshold digest per eligible clinic recipient.
 */
export const lowStockEscalationAndDigestFunction = inngest.createFunction(
  {
    id: "low-stock-escalation-and-digest",
    triggers: [{ cron: "TZ=Africa/Cairo 0 8 * * *" }],
  },
  async ({ step }) => {
    const escalation = await step.run("run-low-stock-escalation", async () => {
      return runLowStockEscalationJob();
    });

    const digest = await step.run("run-daily-low-stock-digest", async () => {
      return runDailyLowStockDigestJob();
    });

    return { escalation, digest };
  }
);
