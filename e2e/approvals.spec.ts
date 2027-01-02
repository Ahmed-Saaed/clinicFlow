import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

test.use({
  baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  extraHTTPHeaders: {
    "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 160) + 50}`,
  },
});

const DEMO_OWNER_EMAIL = "owner.demo@clinicflow.example";
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD ?? "ClinicFlowDemo!2026";
const RUN_TAG = `E2E-APPR-${Date.now().toString().slice(-6)}`;
const E2E_INSURER_NAME = `E2E Insurer ${RUN_TAG}`;

let signInCounter = 0;

async function signIn(
  page: import("@playwright/test").Page,
  email: string
): Promise<void> {
  signInCounter += 1;
  const octet3 = Math.floor(Math.random() * 200) + 20;
  const octet4 = ((Date.now() + signInCounter * 19) % 240) + 10;
  await page.setExtraHTTPHeaders({
    "x-forwarded-for": `198.51.${octet3}.${octet4}`,
  });
  await page.goto("/en/sign-in", { waitUntil: "domcontentloaded" });
  await page.locator("#sign-in-email").fill(email);
  await page.locator("#sign-in-password").fill(DEMO_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/en\/desk/, { timeout: 25_000 });
}

test.describe("Insurers, approval requests & chase list (Feature 12)", () => {
  test.describe.configure({ mode: "serial", timeout: 120_000 });

  test.afterAll(async () => {
    const prisma = new PrismaClient();
    try {
      const demoClinic = await prisma.clinic.findFirst({
        where: { isDemo: true },
        select: { id: true },
      });
      if (!demoClinic) return;

      const createdInsurers = await prisma.insurer.findMany({
        where: {
          clinicId: demoClinic.id,
          name: E2E_INSURER_NAME,
        },
        select: { id: true },
      });
      const insurerIds = createdInsurers.map((row) => row.id);

      if (insurerIds.length > 0) {
        const createdApprovals = await prisma.approvalRequest.findMany({
          where: {
            clinicId: demoClinic.id,
            insurerId: { in: insurerIds },
          },
          select: { id: true },
        });
        const approvalIds = createdApprovals.map((row) => row.id);

        if (approvalIds.length > 0) {
          await prisma.approvalChaseTask.deleteMany({
            where: {
              clinicId: demoClinic.id,
              approvalRequestId: { in: approvalIds },
            },
          });
          await prisma.auditLog.deleteMany({
            where: {
              clinicId: demoClinic.id,
              entityId: { in: approvalIds },
            },
          });
          await prisma.approvalRequest.deleteMany({
            where: {
              clinicId: demoClinic.id,
              id: { in: approvalIds },
            },
          });
        }

        await prisma.auditLog.deleteMany({
          where: {
            clinicId: demoClinic.id,
            entityId: { in: insurerIds },
          },
        });
        await prisma.insurer.deleteMany({
          where: {
            clinicId: demoClinic.id,
            id: { in: insurerIds },
          },
        });
      }
    } finally {
      await prisma.$disconnect();
    }
  });

  test("renders bilingual EN LTR and AR RTL approvals workspace with zero overflow or missing keys", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);

    // English LTR desktop
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/en/approvals", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByText("Daily overdue summary by insurer")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("D2740").first()).toBeVisible({ timeout: 15_000 });
    expect(await page.locator("body").innerText()).not.toContain("[MISSING:");

    // Arabic RTL desktop + mobile overflow check
    await page.goto("/ar/approvals", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByText("الملخص اليومي للموافقات المتأخرة حسب الشركة")
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("D2740").first()).toBeVisible({ timeout: 15_000 });
    expect(await page.locator("body").innerText()).not.toContain("[MISSING:");

    const desktopOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    );
    expect(desktopOverflow).toBe(false);

    await page.setViewportSize({ width: 375, height: 812 });
    const mobileOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    );
    expect(mobileOverflow).toBe(false);
  });

  test("executes Scenario E end to end: insurer, overdue sorting, idempotent chase job, rejection guard, and approval close", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Create a 24h insurer via the Insurers tab UI
    await page.goto("/en/approvals?tab=insurers", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Add insurer" }).click();
    await page.locator("#insurer-name").fill(E2E_INSURER_NAME);
    await page.locator("#insurer-channel").fill("e2e-chase@insurer.example");
    await page.locator("#insurer-turnaround").fill("24");

    const createInsurerResponse = page.waitForResponse(
      (res) => res.url().includes("/api/insurers") && res.request().method() === "POST"
    );
    await page.locator('form button[type="submit"]').click();
    const insurerRes = await createInsurerResponse;
    expect(insurerRes.status()).toBe(201);
    await expect(page.getByText(E2E_INSURER_NAME)).toBeVisible({ timeout: 15_000 });

    const lookupInsurerRes = await page.request.get(
      `/api/insurers?q=${encodeURIComponent(E2E_INSURER_NAME)}`
    );
    expect(lookupInsurerRes.status()).toBe(200);
    const lookupInsurerData = (await lookupInsurerRes.json()) as {
      items: Array<{ id: string; name: string }>;
    };
    const createdInsurer = lookupInsurerData.items.find(
      (item) => item.name === E2E_INSURER_NAME
    );
    expect(createdInsurer).toBeDefined();

    // Fetch a demo patient and create a 30h overdue approval + 10h within-SLA approval
    const patientsRes = await page.request.get("/api/patients?page=1&pageSize=5");
    expect(patientsRes.status()).toBe(200);
    const patientsData = (await patientsRes.json()) as { items: Array<{ id: string }> };
    const patientId = patientsData.items[0]!.id;

    const now = Date.now();
    const overdueRes = await page.request.post("/api/approval-requests", {
      data: {
        patientId,
        insurerId: createdInsurer!.id,
        serviceCode: `${RUN_TAG}-30H`,
        requestedAt: new Date(now - 30 * 3_600_000).toISOString(),
      },
    });
    expect(overdueRes.status()).toBe(201);
    const overdueApproval = (await overdueRes.json()) as { id: string };

    const withinSlaRes = await page.request.post("/api/approval-requests", {
      data: {
        patientId,
        insurerId: createdInsurer!.id,
        serviceCode: `${RUN_TAG}-10H`,
        requestedAt: new Date(now - 10 * 3_600_000).toISOString(),
      },
    });
    expect(withinSlaRes.status()).toBe(201);

    // Reload Chase List: 30h overdue appears, 10h within-SLA does not
    await page.goto("/en/approvals", { waitUntil: "domcontentloaded" });
    const overdueRow = page.locator("tr", { hasText: `${RUN_TAG}-30H` });
    await expect(overdueRow).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("tr", { hasText: `${RUN_TAG}-10H` })).toHaveCount(0);

    // Run idempotent daily chase job twice from the UI and verify exactly one task exists
    const run1Promise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/approval-requests/chase-list/run") &&
        res.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Generate today's chase tasks" }).click();
    expect((await run1Promise).status()).toBe(200);

    const run2Promise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/approval-requests/chase-list/run") &&
        res.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Generate today's chase tasks" }).click();
    expect((await run2Promise).status()).toBe(200);

    const detailAfterRunsRes = await page.request.get(
      `/api/approval-requests/${overdueApproval.id}`
    );
    expect(detailAfterRunsRes.status()).toBe(200);
    const detailAfterRuns = (await detailAfterRunsRes.json()) as {
      chaseTasks: Array<{ id: string }>;
    };
    expect(detailAfterRuns.chaseTasks).toHaveLength(1);

    // Open drawer, verify Rejected without reason is refused inline, then close as Approved
    await overdueRow.getByRole("button", { name: "Log chase" }).click();
    await expect(page.getByText("Hours waiting (live)")).toBeVisible({
      timeout: 15_000,
    });

    await page.locator("#close-status").click();
    await page.getByRole("option", { name: "Rejected" }).click();
    await page.getByRole("button", { name: "Confirm close" }).click();
    await expect(
      page.getByText(/Please enter a reason before marking as rejected/i)
    ).toBeVisible();

    await page.locator("#close-status").click();
    await page.getByRole("option", { name: "Approved" }).click();
    const closePromise = page.waitForResponse(
      (res) => res.url().includes("/close") && res.request().method() === "PATCH"
    );
    await page.getByRole("button", { name: "Confirm close" }).click();
    expect((await closePromise).status()).toBe(200);

    await page.keyboard.press("Escape");
    await expect(page.locator("tr", { hasText: `${RUN_TAG}-30H` })).toHaveCount(0, {
      timeout: 15_000,
    });
  });
});
