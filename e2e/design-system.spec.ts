import { expect, test } from "@playwright/test";

test.describe("Design system & bilingual RTL/LTR foundation", () => {
  test("redirects / to /ar and keeps /api/health unredirected", async ({
    page,
    request,
  }) => {
    const healthResponse = await request.get("/api/health", {
      maxRedirects: 0,
    });
    expect(healthResponse.status()).toBeLessThan(400);
    expect(healthResponse.headers()["content-type"]).toContain("application/json");

    await page.goto("/");
    await expect(page).toHaveURL(/\/ar\/?$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("renders /ar/design-system and /en/design-system with zero horizontal overflow", async ({
    page,
  }) => {
    for (const { path, lang, dir } of [
      { path: "/ar/design-system", lang: "ar", dir: "rtl" },
      { path: "/en/design-system", lang: "en", dir: "ltr" },
    ]) {
      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 375, height: 812 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto(path);

        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        await expect(page.locator("html")).toHaveAttribute("dir", dir);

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
  });

  test("switches locales while preserving route and query parameters", async ({
    page,
  }) => {
    await page.goto("/ar/design-system?tab=tokens");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    await page.getByRole("button", { name: "تغيير اللغة" }).click();
    await expect(page).toHaveURL(/\/en\/design-system\?tab=tokens$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  });
});
