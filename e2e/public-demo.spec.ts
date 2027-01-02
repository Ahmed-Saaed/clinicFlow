import { expect, test } from "@playwright/test";

test.use({
  baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  extraHTTPHeaders: {
    "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 150) + 50}`,
  },
});

test.describe("Public landing page, SEO, and interactive sandbox demo (Spec 0007)", () => {
  test.describe.configure({ mode: "serial", timeout: 60_000 });

  test("renders /ar, /en, /privacy, and /terms in RTL/LTR with SEO metadata and zero overflow (AC-1, AC-2, AC-3)", async ({
    page,
  }) => {
    for (const { path, lang, dir, expectJsonLd } of [
      { path: "/ar", lang: "ar", dir: "rtl", expectJsonLd: true },
      { path: "/en", lang: "en", dir: "ltr", expectJsonLd: true },
      { path: "/ar/privacy", lang: "ar", dir: "rtl", expectJsonLd: false },
      { path: "/en/privacy", lang: "en", dir: "ltr", expectJsonLd: false },
      { path: "/ar/terms", lang: "ar", dir: "rtl", expectJsonLd: false },
      { path: "/en/terms", lang: "en", dir: "ltr", expectJsonLd: false },
    ]) {
      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 375, height: 812 },
      ]) {
        await page.setViewportSize(viewport);
        const response = await page.goto(path);
        expect(response?.status()).toBe(200);

        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        await expect(page.locator("html")).toHaveAttribute("dir", dir);

        const canonical = await page
          .locator('link[rel="canonical"]')
          .getAttribute("href");
        expect(canonical).toContain(path);

        if (expectJsonLd) {
          const ldText = await page
            .locator('script[type="application/ld+json"]')
            .textContent();
          expect(ldText).toContain("SoftwareApplication");
          await expect(
            page.locator('link[rel="alternate"][hreflang="ar"]')
          ).toHaveCount(1);
          await expect(
            page.locator('link[rel="alternate"][hreflang="en"]')
          ).toHaveCount(1);
          await expect(
            page.locator('link[rel="alternate"][hreflang="x-default"]')
          ).toHaveCount(1);
        }

        const hasOverflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth > document.documentElement.clientWidth
        );
        expect(
          hasOverflow,
          `Horizontal overflow detected on ${path} at ${viewport.width}px`
        ).toBe(false);
      }
    }

    // Mobile drawer accessibility on /ar at 375px (opens dialog and closes via Escape).
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/ar");
    const menuTrigger = page.getByRole("button", { name: "فتح قائمة التنقل" });
    await expect(menuTrigger).toBeVisible();
    await menuTrigger.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Sign-in page emits noindex, nofollow (AC-2).
    await page.goto("/en/sign-in");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex.*nofollow/
    );
  });

  test("serves /robots.txt and /sitemap.xml with 200 and no locale redirect (AC-2)", async ({
    request,
  }) => {
    const robotsRes = await request.get("/robots.txt", { maxRedirects: 0 });
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Disallow: /api/");
    expect(robotsText).toContain("Disallow: /desk");
    expect(robotsText).toContain("sitemap.xml");

    const sitemapRes = await request.get("/sitemap.xml", { maxRedirects: 0 });
    expect(sitemapRes.status()).toBe(200);
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).toContain("/ar");
    expect(sitemapText).toContain("/en");
    expect(sitemapText).toContain("/ar/privacy");
    expect(sitemapText).toContain("/en/terms");
    expect(sitemapText).not.toContain("/desk");
  });

  test("launches interactive sandbox in one click, switches Owner -> Desk off /settings, and exits cleanly (AC-4, AC-5, AC-8)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/en");

    // Launch one-click Owner sandbox demo from the landing Hero.
    await page.getByTestId("demo-launch-owner").first().click();
    await expect(page).toHaveURL(/\/en\/desk/, { timeout: 20_000 });

    // Demo Sandbox Banner is visible with Owner active.
    const banner = page.getByTestId("demo-sandbox-banner");
    await expect(banner).toBeVisible();
    await expect(page.getByTestId("demo-switch-owner")).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    // Navigate to Owner-only /en/settings, then switch to Desk -> clean redirect to /en/desk.
    await page.goto("/en/settings");
    await expect(
      page.getByRole("heading", { name: "Clinic Settings & Staff" })
    ).toBeVisible();

    await page.getByTestId("demo-switch-desk").click();
    await expect(page).toHaveURL(/\/en\/desk/, { timeout: 20_000 });
    await expect(page.getByTestId("demo-switch-desk")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(
      page.getByRole("navigation").getByRole("link", { name: "Clinic Settings" })
    ).toHaveCount(0);

    // Switch back to Owner and verify Settings link reappears (AC-5).
    await page.getByTestId("demo-switch-owner").click();
    await expect(page.getByTestId("demo-switch-owner")).toHaveAttribute(
      "aria-pressed",
      "true",
      { timeout: 20_000 }
    );
    await expect(
      page.getByRole("navigation").getByRole("link", { name: "Clinic Settings" })
    ).toBeVisible();

    // Exit Demo returns cleanly to the public landing page.
    await page.getByTestId("demo-exit-button").click();
    await expect(page).toHaveURL(/\/en\/?$/, { timeout: 20_000 });
  });
});
