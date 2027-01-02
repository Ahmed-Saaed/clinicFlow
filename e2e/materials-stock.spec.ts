import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

test.use({
  baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  extraHTTPHeaders: {
    "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 160) + 50}`,
  },
});

const DEMO_OWNER_EMAIL = "owner.demo@clinicflow.example";
const DEMO_DESK_EMAIL = "desk.demo@clinicflow.example";
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD ?? "ClinicFlowDemo!2026";
const E2E_MATERIAL_NAME = `E2E Gauze Pack ${Date.now().toString().slice(-4)}`;
const E2E_SUPPLIER_NAME = `E2E Delta Med ${Date.now().toString().slice(-4)}`;

async function signIn(
  page: import("@playwright/test").Page,
  email: string
): Promise<void> {
  await page.goto("/en/sign-in", { waitUntil: "domcontentloaded" });
  await page.locator("#sign-in-email").fill(email);
  await page.locator("#sign-in-password").fill(DEMO_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/en\/desk/, { timeout: 25_000 });
}

test.describe("Materials, suppliers & stock ledger (Feature 10, Spec 0008)", () => {
  test.describe.configure({ mode: "serial", timeout: 120_000 });

  test.afterAll(async () => {
    const prisma = new PrismaClient();
    try {
      const demoClinic = await prisma.clinic.findFirst({
        where: { isDemo: true },
        select: { id: true },
      });
      if (!demoClinic) return;

      const materials = await prisma.material.findMany({
        where: { clinicId: demoClinic.id, name: E2E_MATERIAL_NAME },
        select: { id: true },
      });
      const matIds = materials.map((m) => m.id);

      if (matIds.length > 0) {
        await prisma.notification.deleteMany({
          where: {
            clinicId: demoClinic.id,
            relatedEntityId: { in: matIds },
          },
        });
        await prisma.stockMovement.deleteMany({
          where: { clinicId: demoClinic.id, materialId: { in: matIds } },
        });
        await prisma.material.deleteMany({
          where: { clinicId: demoClinic.id, id: { in: matIds } },
        });
      }

      await prisma.supplier.deleteMany({
        where: { clinicId: demoClinic.id, name: E2E_SUPPLIER_NAME },
      });

      await prisma.clinic.update({
        where: { id: demoClinic.id },
        data: { allowNegativeStock: false },
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  test("renders /en/materials (LTR) and /ar/materials (RTL) with zero overflow and no missing keys (AC-8)", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);

    for (const { path, lang, dir, heading } of [
      {
        path: "/en/materials",
        lang: "en",
        dir: "ltr",
        heading: "Stock & Suppliers",
      },
      {
        path: "/ar/materials",
        lang: "ar",
        dir: "rtl",
        heading: "المخزون والموردون",
      },
    ]) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page.locator("main h1")).toContainText(heading, {
        timeout: 25_000,
      });
      await expect(page.locator("table")).toBeVisible({ timeout: 25_000 });

      const desktopMetrics = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        dir: document.documentElement.dir,
        hasMissing: document.body.innerText.includes("[MISSING:"),
        overflowX:
          document.documentElement.scrollWidth > document.documentElement.clientWidth,
      }));
      expect(desktopMetrics.lang).toBe(lang);
      expect(desktopMetrics.dir).toBe(dir);
      expect(desktopMetrics.hasMissing).toBe(false);
      expect(desktopMetrics.overflowX).toBe(false);

      await page.setViewportSize({ width: 375, height: 812 });
      const mobileOverflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(mobileOverflow).toBe(false);
    }
  });

  test("creates material, records ledger movements, blocks negative stock, acknowledges alert, and archives cleanly (AC-1, AC-3, AC-4, AC-5)", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/en/materials", { waitUntil: "domcontentloaded" });
    await expect(page.locator("table")).toBeVisible({ timeout: 25_000 });

    // Create material with default threshold
    await page.getByRole("button", { name: "Add material" }).first().click();
    await page.locator("#material-name").fill(E2E_MATERIAL_NAME);
    await page.locator("#material-category").fill("Consumables");
    await page.getByRole("button", { name: "Create material" }).click();

    const row = page.locator("tr", { hasText: E2E_MATERIAL_NAME });
    await expect(row).toBeVisible({ timeout: 25_000 });
    await expect(row).toContainText("Clinic default");

    // Open Stock Ledger Drawer and record PURCHASE_IN +10 then USE_OUT -7
    await row.getByRole("button", { name: "Stock ledger" }).click();
    await expect(page.locator("#movement-quantity")).toBeVisible({
      timeout: 25_000,
    });

    await page.locator("#movement-type").click();
    await page.getByRole("option", { name: /Purchase in/i }).click();
    await page.locator("#movement-quantity").fill("10");
    await page.locator("#movement-reason").fill("E2E initial restock");
    await page.getByRole("button", { name: "Record movement" }).click();
    await expect(page.getByText("E2E initial restock")).toBeVisible({
      timeout: 25_000,
    });

    await page.locator("#movement-type").click();
    await page.getByRole("option", { name: /Use out/i }).click();
    await page.locator("#movement-quantity").fill("7");
    await page.locator("#movement-reason").fill("E2E daily usage");
    await page.getByRole("button", { name: "Record movement" }).click();
    await expect(page.getByText("E2E daily usage")).toBeVisible({
      timeout: 25_000,
    });

    // Attempt negative stock (-5 against 3) while allowNegativeStock = false -> inline error
    await page.locator("#movement-quantity").fill("5");
    await page.locator("#movement-reason").fill("E2E blocked negative");
    await page.getByRole("button", { name: "Record movement" }).click();
    await expect(page.locator('[role="dialog"]')).toContainText(/negative/i, {
      timeout: 25_000,
    });

    await page.keyboard.press("Escape");

    // Acknowledge open low-stock alert in Alerts tab
    await page.getByRole("tab", { name: /Low-Stock Alerts/i }).click();
    const alertCard = page
      .locator('[data-slot="card"]', { hasText: E2E_MATERIAL_NAME })
      .first();
    await expect(alertCard).toBeVisible({ timeout: 25_000 });
    await alertCard.getByRole("button", { name: "Acknowledge" }).click();
    await expect(alertCard).toBeHidden({ timeout: 25_000 });

    // Confirm material with history has no Delete button and can be archived
    await page.getByRole("tab", { name: /Stock & Catalogue/i }).click();
    await expect(row).toBeVisible({ timeout: 25_000 });
    await expect(row.getByRole("button", { name: "Delete" })).toHaveCount(0);
    await row.getByRole("button", { name: "Archive" }).click();
    await expect(row).toBeHidden({ timeout: 25_000 });
  });

  test("creates supplier with E.164 BidiIsolate phone and blocks unauthorized Desk access (AC-2, AC-8)", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);
    await page.goto("/en/materials", { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: /Suppliers/i }).click();

    await page.getByRole("button", { name: "Add supplier" }).first().click();
    await page.locator("#supplier-name").fill(E2E_SUPPLIER_NAME);
    await page.locator("#supplier-phone").fill("01001234567");
    await page.locator("#supplier-notes").fill("E2E delivery note");
    await page.getByRole("button", { name: "Create supplier" }).click();

    const supRow = page.locator("tr", { hasText: E2E_SUPPLIER_NAME });
    await expect(supRow).toBeVisible({ timeout: 25_000 });
    await expect(supRow.locator('bdi[dir="ltr"]')).toContainText("+20 100 123 4567");

    // Sign in as Desk in a fresh session and confirm 403 on /api/materials and Access restricted UI
    await page.context().clearCookies();
    await signIn(page, DEMO_DESK_EMAIL);
    await page.goto("/en/materials", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Access restricted")).toBeVisible({
      timeout: 25_000,
    });
    const apiStatus = await page.evaluate(async () => {
      const r = await fetch("/api/materials");
      return r.status;
    });
    expect(apiStatus).toBe(403);
  });
});
