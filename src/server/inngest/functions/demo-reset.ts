import { inngest } from "@/server/inngest/client";
import { getDemoSandboxEnv } from "@/server/lib/env";
import { resetDemoClinicData } from "@/server/services/demo.service";

/**
 * Nightly `02:00` `Africa/Cairo` cron job that atomically wipes visitor edits
 * scoped strictly to `DEMO_IDS.clinic` (`isDemo = true`) and re-seeds the clean
 * relative Today/Tomorrow fictional baseline.
 */
export const demoResetSandboxFunction = inngest.createFunction(
  {
    id: "demo-reset-sandbox",
    name: "Nightly Cairo Demo Sandbox Reset",
    triggers: [{ cron: "TZ=Africa/Cairo 0 2 * * *" }],
  },
  async ({ step }) => {
    const demoEnv = getDemoSandboxEnv();
    if (!demoEnv.enabled) {
      return { skipped: true, reason: "DEMO_SANDBOX_DISABLED" };
    }

    const result = await step.run("reset-demo-clinic-data", async () => {
      return resetDemoClinicData({
        actorUserId: null,
        actorSource: "JOB",
      });
    });

    return {
      skipped: false,
      resetAtUtc: result.resetAtUtc,
      dateCairo: result.dateCairo,
    };
  }
);
