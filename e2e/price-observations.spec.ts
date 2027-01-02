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
const DEMO_MATERIAL_1 = "00000000-0000-4000-8000-000000000301";
const DEMO_SUPPLIER_1 = "00000000-0000-4000-8000-000000000311";
const RUN_TAG = `E2E-PRICE-${Date.now().toString().slice(-6)}`;
const E2E_MATERIAL_NAME = `E2E Price Material ${RUN_TAG}`;

let signInCounter = 0;

async function signIn(
  page: import("@playwright/test").Page,
  email: string
): Promise<void> {
  signInCounter += 1;
  const octet3 = Math.floor(Math.random() * 200) + 20;
  const octet4 = ((Date.now() + signInCounter * 17) % 240) + 10;
  await page.setExtraHTTPHeaders({
    "x-forwarded-for": `198.51.${octet3}.${octet4}`,
  });
  await page.goto("/en/sign-in", { waitUntil: "domcontentloaded" });
  await page.locator("#sign-in-email").fill(email);
  await page.locator("#sign-in-password").fill(DEMO_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/en\/desk/, { timeout: 25_000 });
}

test.describe("Supplier price observations & alerts (Feature 11)", () => {
  test.describe.configure({ mode: "serial", timeout: 120_000 });

  test.afterAll(async () => {
    const prisma = new PrismaClient();
    try {
      const demoClinic = await prisma.clinic.findFirst({
        where: { isDemo: true },
        select: { id: true },
      });
      if (!demoClinic) return;

      const createdObs = await prisma.materialPriceObservation.findMany({
        where: {
          clinicId: demoClinic.id,
          sourceReference: { startsWith: RUN_TAG },
        },
        select: { id: true },
      });
      const obsIds = createdObs.map((row) => row.id);

      if (obsIds.length > 0) {
        await prisma.notification.deleteMany({
          where: {
            clinicId: demoClinic.id,
            relatedEntityId: { in: obsIds },
          },
        });
        await prisma.auditLog.deleteMany({
          where: {
            clinicId: demoClinic.id,
            entityId: { in: obsIds },
          },
        });
        await prisma.materialPriceObservation.deleteMany({
          where: {
            clinicId: demoClinic.id,
            id: { in: obsIds },
          },
        });
      }

      await prisma.material.deleteMany({
        where: {
          clinicId: demoClinic.id,
          name: E2E_MATERIAL_NAME,
        },
      });
    } finally {
      await prisma.$disconnect();
    }
  });

  test("renders bilingual EN LTR and AR RTL price drawers with per-supplier history, mandatory date/source, and zero market averages", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);

    // English LTR desktop + mobile overflow check
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/en/materials", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    const enRow = page.locator("tr", { hasText: "Composite Resin Syringe" });
    await expect(enRow).toBeVisible({ timeout: 15_000 });
    await enRow.getByRole("button", { name: "Prices" }).click();

    const enDialog = page.locator('[role="dialog"]');
    await expect(enDialog.getByText("Latest price per supplier")).toBeVisible({
      timeout: 15_000,
    });
    await expect(enDialog.getByText("Price history (3)")).toBeVisible();
    await expect(
      enDialog.getByText(/No market prices or cross-supplier averages/i)
    ).toBeVisible();
    await expect(enDialog.getByText("INV-DEMO-2027-042").first()).toBeVisible();
    await expect(enDialog.getByText("QT-DEMO-2027-029").first()).toBeVisible();
    await expect(enDialog.getByText("INV-DEMO-2027-001")).toBeVisible();
    await expect(enDialog.getByText("+15.00%").first()).toBeVisible();
    expect(await enDialog.innerText()).not.toContain("[MISSING:");

    await page.keyboard.press("Escape");

    // Arabic RTL desktop + mobile overflow check
    await page.goto("/ar/materials", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    const arRow = page.locator("tr", { hasText: "Composite Resin Syringe" });
    await expect(arRow).toBeVisible({ timeout: 15_000 });
    await arRow.getByRole("button", { name: "الأسعار" }).click();

    const arDialog = page.locator('[role="dialog"]');
    await expect(arDialog.getByText("آخر سعر لكل مورد")).toBeVisible({
      timeout: 15_000,
    });
    await expect(arDialog.getByText("سجل الأسعار (3)")).toBeVisible();
    expect(await arDialog.innerText()).not.toContain("[MISSING:");

    await page.setViewportSize({ width: 375, height: 812 });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(hasOverflow).toBe(false);
  });

  test("rejects missing source or date at UI and API boundaries without writing partial rows", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);
    await page.goto("/en/materials", { waitUntil: "domcontentloaded" });

    const row = page.locator("tr", { hasText: "Composite Resin Syringe" });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.getByRole("button", { name: "Prices" }).click();

    const dialog = page.locator('[role="dialog"]');
    await expect(dialog.getByText("Price history (3)")).toBeVisible({
      timeout: 15_000,
    });

    await dialog.getByRole("button", { name: "Record price" }).click();
    await dialog.locator("#price-amount").fill("550");
    await dialog.locator("#price-source-ref").fill("");
    await dialog.getByRole("button", { name: "Save observation" }).click();

    await expect(dialog.getByText("Source reference is required.")).toBeVisible();
    await expect(dialog.locator("#price-source-ref")).toHaveAttribute(
      "aria-invalid",
      "true"
    );
    await expect(dialog.getByText("Price history (3)")).toBeVisible();

    const apiChecks = await page.evaluate(
      async ({ matId, supId }) => {
        const missingSource = await fetch(`/api/materials/${matId}/prices`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            supplierId: supId,
            unitPriceMinor: 55000,
            unitPriced: "syringe",
            observedAt: "2027-01-02",
            sourceType: "INVOICE",
            sourceReference: "   ",
          }),
        });
        const missingDate = await fetch(`/api/materials/${matId}/prices`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            supplierId: supId,
            unitPriceMinor: 55000,
            unitPriced: "syringe",
            observedAt: "",
            sourceType: "INVOICE",
            sourceReference: "INV-NO-DATE",
          }),
        });
        return {
          missingSourceStatus: missingSource.status,
          missingDateStatus: missingDate.status,
        };
      },
      { matId: DEMO_MATERIAL_1, supId: DEMO_SUPPLIER_1 }
    );

    expect(apiChecks.missingSourceStatus).toBe(422);
    expect(apiChecks.missingDateStatus).toBe(422);
  });

  test("handles zero prior price, isolates currencies, deduplicates duplicate alerts, and loads PRICE_CHANGE alerts on initial Alerts tab render", async ({
    page,
  }) => {
    await signIn(page, DEMO_OWNER_EMAIL);
    await page.goto("/en/materials", { waitUntil: "domcontentloaded" });

    const edge = await page.evaluate(
      async ({ supId, runTag, matName }) => {
        const matRes = await fetch("/api/materials", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: matName,
            unit: "BOX",
            category: "Consumables",
          }),
        });
        const matBody = await matRes.json();
        const matId = matBody.id as string;

        const post = async (payload: Record<string, unknown>) => {
          const r = await fetch(`/api/materials/${matId}/prices`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          });
          return { status: r.status, body: await r.json() };
        };

        const zero = await post({
          supplierId: supId,
          unitPriceMinor: 0,
          currencyCode: "EGP",
          quantityPriced: 1,
          unitPriced: "box of 100",
          observedAt: "2027-01-01",
          sourceType: "RECEIPT",
          sourceReference: `${runTag}-ZERO`,
        });

        const paidAfterZero = await post({
          supplierId: supId,
          unitPriceMinor: 25000,
          currencyCode: "EGP",
          quantityPriced: 1,
          unitPriced: "box of 100",
          observedAt: "2027-01-02",
          sourceType: "INVOICE",
          sourceReference: `${runTag}-PAID`,
        });

        const usd = await post({
          supplierId: supId,
          unitPriceMinor: 2500,
          currencyCode: "USD",
          quantityPriced: 1,
          unitPriced: "box of 100",
          observedAt: "2027-01-02",
          sourceType: "QUOTE",
          sourceReference: `${runTag}-USD`,
        });

        const incPayload = {
          supplierId: supId,
          unitPriceMinor: 30000,
          currencyCode: "EGP",
          quantityPriced: 1,
          unitPriced: "box of 100",
          observedAt: "2027-01-02",
          sourceType: "INVOICE",
          sourceReference: `${runTag}-INC`,
        };
        const incFirst = await post(incPayload);
        const incDuplicate = await post(incPayload);

        return { zero, paidAfterZero, usd, incFirst, incDuplicate };
      },
      { supId: DEMO_SUPPLIER_1, runTag: RUN_TAG, matName: E2E_MATERIAL_NAME }
    );

    expect(edge.zero.status).toBe(201);
    expect(edge.paidAfterZero.status).toBe(201);
    expect(edge.paidAfterZero.body.observation.comparison.percentageChange).toBeNull();
    expect(
      edge.paidAfterZero.body.observation.comparison.percentageUnavailableReason
    ).toBe("PRIOR_PRICE_ZERO");
    expect(edge.paidAfterZero.body.alertTriggered).toBe(false);
    expect(edge.paidAfterZero.body.alertsCreated).toBe(0);

    expect(edge.usd.status).toBe(201);
    expect(edge.usd.body.observation.comparison).toBeNull();

    expect(edge.incFirst.status).toBe(201);
    expect(edge.incFirst.body.alertTriggered).toBe(true);
    expect(edge.incFirst.body.alertsCreated).toBe(1);

    expect(edge.incDuplicate.status).toBe(200);
    expect(edge.incDuplicate.body.deduplicated).toBe(true);
    expect(edge.incDuplicate.body.alertsCreated).toBe(0);

    // Regression check: Alerts tab MUST display PRICE_CHANGE cards on initial load
    await page.goto("/en/materials?tab=alerts", {
      waitUntil: "domcontentloaded",
    });
    const main = page.locator("main");
    await expect(main.getByText("Price-change alert rules")).toBeVisible({
      timeout: 15_000,
    });
    await expect(main.getByText(`${RUN_TAG}-INC`)).toBeVisible({
      timeout: 15_000,
    });
    await expect(main.getByText("INV-DEMO-2027-042")).toBeVisible();

    // Header Notification Bell also renders PRICE_CHANGE with observed date and source
    await page.getByRole("button", { name: "Notifications" }).click();
    const bellMenu = page.locator('[role="menu"]');
    await expect(bellMenu.getByText(`${RUN_TAG}-INC`)).toBeVisible({
      timeout: 10_000,
    });
  });

  test("blocks unauthorized Desk users from reading or writing supplier prices (403)", async ({
    browser,
  }) => {
    const deskContext = await browser.newContext({
      baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
      extraHTTPHeaders: {
        "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 160) + 50}`,
      },
    });
    const deskPage = await deskContext.newPage();

    try {
      await signIn(deskPage, DEMO_DESK_EMAIL);

      const statuses = await deskPage.evaluate(async (matId) => {
        const getPrices = await fetch(`/api/materials/${matId}/prices`);
        const postPrices = await fetch(`/api/materials/${matId}/prices`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        });
        const getRules = await fetch("/api/materials/price-alert-rules");
        const putRules = await fetch("/api/materials/price-alert-rules", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            materialId: null,
            direction: "INCREASE",
            thresholdPercent: 10,
            enabled: true,
          }),
        });
        return {
          getPrices: getPrices.status,
          postPrices: postPrices.status,
          getRules: getRules.status,
          putRules: putRules.status,
        };
      }, DEMO_MATERIAL_1);

      expect(statuses.getPrices).toBe(403);
      expect(statuses.postPrices).toBe(403);
      expect(statuses.getRules).toBe(403);
      expect(statuses.putRules).toBe(403);
    } finally {
      await deskContext.close();
    }
  });
});
