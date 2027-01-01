import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

test.use({
  baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  extraHTTPHeaders: {
    "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 20}`,
  },
});

const DEMO_OWNER_EMAIL = "owner.demo@clinicflow.example";
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD ?? "ClinicFlowDemo!2026";
const E2E_MANUAL_PHONE_LOCAL = "01067778899";
const E2E_MANUAL_PHONE_E164 = "+201067778899";
const E2E_CSV_PHONE_E164 = "+201157778899";

test.describe("Appointments and CSV import (Feature 6)", () => {
  test.describe.configure({ mode: "serial", timeout: 90_000 });

  test.afterAll(async () => {
    // Clean up only the fictional E2E test records created in the demo clinic.
    const prisma = new PrismaClient();
    try {
      const demoClinic = await prisma.clinic.findFirst({
        where: { isDemo: true },
        select: { id: true },
      });
      if (!demoClinic) {
        return;
      }

      const testPatients = await prisma.patient.findMany({
        where: {
          clinicId: demoClinic.id,
          phoneE164: { in: [E2E_MANUAL_PHONE_E164, E2E_CSV_PHONE_E164] },
        },
        select: { id: true },
      });
      const patientIds = testPatients.map((p) => p.id);
      if (patientIds.length > 0) {
        await prisma.appointment.deleteMany({
          where: { clinicId: demoClinic.id, patientId: { in: patientIds } },
        });
        await prisma.patientConsent.deleteMany({
          where: { clinicId: demoClinic.id, patientId: { in: patientIds } },
        });
        await prisma.patient.deleteMany({
          where: { clinicId: demoClinic.id, id: { in: patientIds } },
        });
      }
    } finally {
      await prisma.$disconnect();
    }
  });

  test("renders bilingual /ar/appointments and /en/appointments with zero overflow, creates a manual appointment, and imports CSV with duplicate protection", async ({
    page,
  }) => {
    // 1. Sign in as seeded Owner.
    await page.goto("/en/sign-in");
    await page.locator("#sign-in-email").fill(DEMO_OWNER_EMAIL);
    await page.locator("#sign-in-password").fill(DEMO_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/en\/desk/, { timeout: 20_000 });

    // 2. Navigate to Appointments via sidebar link and check LTR + RTL viewports.
    await page.getByRole("link", { name: "Appointments" }).click();
    await expect(page).toHaveURL(/\/en\/appointments/, { timeout: 15_000 });
    await expect(
      page.getByRole("heading", { name: "Appointments" })
    ).toBeVisible();

    for (const { path, lang, dir } of [
      { path: "/en/appointments", lang: "en", dir: "ltr" },
      { path: "/ar/appointments", lang: "ar", dir: "rtl" },
    ]) {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await expect(page.locator("html")).toHaveAttribute("dir", dir);

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 375, height: 812 },
      ]) {
        await page.setViewportSize(viewport);
        const hasOverflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth
        );
        expect(
          hasOverflow,
          `Horizontal overflow on ${path} at ${viewport.width}px`
        ).toBe(false);
      }
    }

    // 3. Create a manual appointment in English desktop view.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/en/appointments", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "New appointment" }).click();
    await expect(
      page.getByRole("heading", { name: "New appointment" })
    ).toBeVisible();

    await page.getByLabel("Patient full name").fill("E2E Manual Patient");
    await page.getByLabel("WhatsApp / mobile phone").fill(E2E_MANUAL_PHONE_LOCAL);
    await page.getByLabel("Date (Africa/Cairo)").fill("2027-08-15");
    await page.getByLabel("Start time (Africa/Cairo)").fill("14:30");
    await page.getByRole("button", { name: "Save appointment" }).click();

    await expect(page.getByText("Appointment created.").first()).toBeVisible({
      timeout: 15_000,
    });

    // Filter to that Cairo date and confirm the new appointment renders.
    await page.getByLabel("Filter by Cairo date").fill("2027-08-15");
    await expect(page.getByText("E2E Manual Patient").first()).toBeVisible({
      timeout: 15_000,
    });

    // 4. Import a CSV containing 1 new row + 1 duplicate row, preview, then commit.
    await page.getByRole("button", { name: "Import CSV" }).click();
    await expect(
      page.getByRole("heading", { name: "Import appointments from CSV" })
    ).toBeVisible();

    const csvText = [
      "patient_name,phone,date,time,branch",
      `E2E CSV Patient,01157778899,2027-08-15,15:00,Maadi`,
      `E2E CSV Duplicate,01157778899,2027-08-15,15:00,Maadi`,
    ].join("\n");

    await page.getByLabel("Or paste CSV rows directly").fill(csvText);
    await page.getByRole("button", { name: "Preview import" }).click();

    await expect(
      page.getByRole("button", { name: "Import 1 appointments" })
    ).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Import 1 appointments" }).click();

    await expect(
      page.getByText("Imported 1 appointments (1 duplicates skipped).").first()
    ).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Close" }).first().click();

    await expect(page.getByText("E2E CSV Patient").first()).toBeVisible({
      timeout: 15_000,
    });
  });
});
