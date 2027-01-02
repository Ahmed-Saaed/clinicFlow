import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

test.use({
  baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  extraHTTPHeaders: {
    "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 180) + 40}`,
  },
});

const DEMO_OWNER_EMAIL = "owner.demo@clinicflow.example";
const DEMO_DESK_EMAIL = "desk.demo@clinicflow.example";
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD ?? "ClinicFlowDemo!2026";
const E2E_DESK_PHONE_E164 = "+201077766555";
const E2E_DESK_PATIENT_NAME = "E2E Desk Regression Patient";

async function signIn(
  page: import("@playwright/test").Page,
  email: string
): Promise<void> {
  await page.goto("/en/sign-in", { waitUntil: "domcontentloaded" });
  await page.locator("#sign-in-email").fill(email);
  await page.locator("#sign-in-password").fill(DEMO_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/en\/desk/, { timeout: 20_000 });
}

test.describe("Desk screen & reminder measurement (Feature 8, Spec 0006)", () => {
  test.describe.configure({ mode: "serial", timeout: 120_000 });

  test.afterAll(async () => {
    // Clean up only the fictional E2E patient and linked records created by this suite.
    const prisma = new PrismaClient();
    try {
      const demoClinic = await prisma.clinic.findFirst({
        where: { isDemo: true },
        select: { id: true },
      });
      if (!demoClinic) return;

      const patients = await prisma.patient.findMany({
        where: {
          clinicId: demoClinic.id,
          phoneE164: E2E_DESK_PHONE_E164,
        },
        select: { id: true },
      });
      const patientIds = patients.map((p) => p.id);
      if (patientIds.length === 0) return;

      await prisma.messageEvent.deleteMany({
        where: { clinicId: demoClinic.id, patientId: { in: patientIds } },
      });
      await prisma.reminder.deleteMany({
        where: { clinicId: demoClinic.id, patientId: { in: patientIds } },
      });
      await prisma.appointment.deleteMany({
        where: { clinicId: demoClinic.id, patientId: { in: patientIds } },
      });
      await prisma.patientConsent.deleteMany({
        where: { clinicId: demoClinic.id, patientId: { in: patientIds } },
      });
      await prisma.patient.deleteMany({
        where: { clinicId: demoClinic.id, id: { in: patientIds } },
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  test("renders bilingual /desk and /measurement in Arabic RTL and English LTR with zero overflow and no missing keys (AC-2, AC-8)", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);

    for (const { path, lang, dir, heading } of [
      { path: "/en/desk", lang: "en", dir: "ltr", heading: "Reception Desk" },
      { path: "/ar/desk", lang: "ar", dir: "rtl", heading: "مكتب الاستقبال" },
      {
        path: "/en/measurement",
        lang: "en",
        dir: "ltr",
        heading: "Reminder Measurement",
      },
      {
        path: "/ar/measurement",
        lang: "ar",
        dir: "rtl",
        heading: "قياس فعالية التذكيرات",
      },
    ]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page.locator("html")).toHaveAttribute("dir", dir);
      await expect(page.getByRole("heading", { name: heading })).toBeVisible({
        timeout: 15_000,
      });

      const bodyText = await page.evaluate(() => document.body.innerText);
      expect(bodyText).not.toContain("[MISSING:");

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 375, height: 812 },
      ]) {
        await page.setViewportSize(viewport);
        const hasOverflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth > document.documentElement.clientWidth
        );
        expect(
          hasOverflow,
          `Horizontal overflow on ${path} at ${viewport.width}px`
        ).toBe(false);
      }
    }
  });

  test("pauses polling when tab is hidden, resumes on visible, and shows stale banner after 2 consecutive failures (AC-2)", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Hide tab -> expect 0 poll requests over 5.5s
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    let hiddenPolls = 0;
    const onRequest = (req: import("@playwright/test").Request) => {
      if (req.url().includes("/api/desk?")) hiddenPolls += 1;
    };
    page.on("request", onRequest);
    await page.waitForTimeout(5_500);
    page.off("request", onRequest);
    expect(hiddenPolls).toBe(0);

    // Restore visible -> immediate poll fires
    const resumeRequest = page.waitForRequest(
      (req) => req.url().includes("/api/desk?"),
      { timeout: 10_000 }
    );
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await resumeRequest;

    // Simulate 2 consecutive 500s -> stale banner appears, then clears on retry
    let failures = 0;
    await page.route("**/api/desk?*", async (route) => {
      if (failures < 2) {
        failures += 1;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL", message: "Simulated poll error" },
          }),
        });
      } else {
        await route.continue();
      }
    });

    await page.getByRole("button", { name: "Refresh" }).click();
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Refresh" }).click();

    await expect(page.getByText("Live updates are temporarily paused")).toBeVisible({
      timeout: 10_000,
    });

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Live updates are temporarily paused")).toBeHidden({
      timeout: 15_000,
    });

    await page.unroute("**/api/desk?*");
  });

  test("disables future NO_SHOW, renders Reminder Drawer button labels and cooldown countdown, and cancels via confirmation dialog (AC-4, AC-5)", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Create a tomorrow appointment via authenticated API so it is guaranteed future
    const created = await page.evaluate(
      async ({ name, phone }) => {
        const deskRes = await fetch("/api/desk?day=tomorrow");
        const deskJson = await deskRes.json();
        const res = await fetch("/api/appointments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            patientName: name,
            patientPhone: phone,
            date: deskJson.dateCairo,
            time: "13:00",
          }),
        });
        const body = await res.json();
        return { status: res.status, id: body.appointment?.id as string };
      },
      { name: E2E_DESK_PATIENT_NAME, phone: E2E_DESK_PHONE_E164 }
    );
    expect(created.status).toBe(201);

    await page.getByRole("button", { name: "Tomorrow" }).click();
    const row = page.locator("tr", { hasText: E2E_DESK_PATIENT_NAME }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });

    // AC-4: Future NO_SHOW is disabled
    await expect(row.getByRole("button", { name: "No show" })).toBeDisabled();

    // AC-5 + regression lock: Reminder Drawer renders non-empty button labels from TemplateButton.label
    await row.getByRole("button", { name: "Reminder" }).click();
    await expect(page.getByText("Approved template preview")).toBeVisible({
      timeout: 15_000,
    });
    const drawer = page.locator('[data-slot="sheet-content"]');
    await expect(drawer.getByText("تأكيد الموعد")).toBeVisible();
    await expect(drawer.getByText("إلغاء الموعد")).toBeVisible();

    // Trigger manual resend and verify 201 + live 1-hour cooldown countdown
    const resendPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/reminders/resend") && res.request().method() === "POST",
      { timeout: 25_000 }
    );
    await page.getByRole("button", { name: "Send manual reminder" }).click();
    const resendRes = await resendPromise;
    expect(resendRes.status()).toBe(201);

    await expect(
      drawer.getByRole("button", { name: /Resend available in \d{2}:\d{2}/ })
    ).toBeVisible({ timeout: 10_000 });

    await page.keyboard.press("Escape");

    // AC-4: Cancel with confirmation dialog
    const patchPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/appointments/${created.id}`) &&
        res.request().method() === "PATCH",
      { timeout: 20_000 }
    );
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Cancel appointment?")).toBeVisible();
    await page.getByRole("button", { name: "Confirm cancellation" }).click();
    const patchRes = await patchPromise;
    expect(patchRes.status()).toBe(200);
    await expect(row.getByText("Cancelled")).toBeVisible({ timeout: 15_000 });
  });

  test("shows single-day Today note and gates Export CSV button to Owner over default Desk role (AC-6, AC-7, AC-8)", async ({
    browser,
  }) => {
    // Owner context
    const ownerCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const ownerPage = await ownerCtx.newPage();
    await signIn(ownerPage, DEMO_OWNER_EMAIL);
    await ownerPage.goto("/en/measurement", { waitUntil: "domcontentloaded" });
    await expect(ownerPage.getByRole("button", { name: "Export CSV" })).toBeVisible({
      timeout: 15_000,
    });
    await ownerPage.getByRole("button", { name: "Today" }).click();
    await expect(ownerPage.getByText("Single-day view note")).toBeVisible({
      timeout: 10_000,
    });
    await ownerCtx.close();

    // Desk context
    const deskCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const deskPage = await deskCtx.newPage();
    await signIn(deskPage, DEMO_DESK_EMAIL);
    await deskPage.goto("/en/measurement", { waitUntil: "domcontentloaded" });
    await expect(
      deskPage.getByRole("heading", { name: "Reminder Measurement" })
    ).toBeVisible({ timeout: 15_000 });
    await expect(deskPage.getByRole("button", { name: "Export CSV" })).toHaveCount(0);
    await deskCtx.close();
  });
});
