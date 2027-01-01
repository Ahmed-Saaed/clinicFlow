import { expect, test } from "@playwright/test";

// Align Playwright origin with BETTER_AUTH_URL so cookies and CSRF origin checks
// match local development seamlessly, and isolate rate-limit buckets per test run.
test.use({
  baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
  extraHTTPHeaders: {
    "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 20}`,
  },
});

const DEMO_OWNER_EMAIL = "owner.demo@clinicflow.example";
const DEMO_DESK_EMAIL = "desk.demo@clinicflow.example";
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD ?? "ClinicFlowDemo!2026";

test.describe("Authentication & clinic workspace (Spec 0004)", () => {
  test.describe.configure({ mode: "serial", timeout: 45_000 });
  test("renders bilingual /ar/sign-in and /en/sign-in with zero overflow and LTR email input (AC-1, AC-2)", async ({
    page,
  }) => {
    for (const { path, lang, dir } of [
      { path: "/ar/sign-in", lang: "ar", dir: "rtl" },
      { path: "/en/sign-in", lang: "en", dir: "ltr" },
    ]) {
      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 375, height: 812 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto(path);

        await expect(page.locator("html")).toHaveAttribute("lang", lang);
        await expect(page.locator("html")).toHaveAttribute("dir", dir);

        const emailInput = page.locator("#sign-in-email");
        await expect(emailInput).toBeVisible();
        await expect(emailInput).toHaveAttribute("dir", "ltr");

        const passwordInput = page.locator("#sign-in-password");
        await expect(passwordInput).toBeVisible();

        // Public self-signup is disabled (no sign-up link).
        await expect(page.locator('a[href*="sign-up"]')).toHaveCount(0);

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

  test("shows a generic invalid credentials alert without enumerating accounts (AC-2)", async ({
    page,
  }) => {
    await page.goto("/en/sign-in");

    await page.getByLabel("Work email").fill("unknown.user@clinicflow.example");
    await page.getByLabel("Password").fill("WrongPassword!2026");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(
      page.getByText(
        "Invalid email or password. Please check your credentials and try again."
      )
    ).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/en\/sign-in/, { timeout: 15_000 });
  });

  test("signs in seeded Owner with safe next redirect, httpOnly cookie, settings save, and sign out (AC-2, AC-3, AC-6, AC-8)", async ({
    page,
    context,
  }) => {
    await page.goto("/ar/sign-in?next=/settings");

    await page.locator("#sign-in-email").fill(DEMO_OWNER_EMAIL);
    await page.locator("#sign-in-password").fill(DEMO_PASSWORD);
    await page.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/\/ar\/settings/, { timeout: 20_000 });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    const cookies = await context.cookies();
    const sessionCookie = cookies.find((c) =>
      c.name.includes("clinicflow.session_token")
    );
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe("Lax");

    // Switch to English settings to verify clinic settings persistence and self-deactivate guard.
    await page.goto("/en/settings", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { name: "Clinic Settings & Staff" })
    ).toBeVisible();

    const reminderHourInput = page.getByLabel("Daily reminder send hour (0–23 Cairo)");
    await expect(reminderHourInput).toBeVisible();
    const originalHour = await reminderHourInput.inputValue();
    const nextHour = originalHour === "18" ? "19" : "18";

    await reminderHourInput.fill("");
    await reminderHourInput.fill(nextHour);
    await expect(reminderHourInput).toHaveValue(nextHour);
    const saveButton = page.getByRole("button", { name: "Save settings" });
    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(
      page.getByText("Clinic settings updated successfully.").first()
    ).toBeVisible({ timeout: 15_000 });

    // Restore original reminder hour so demo state stays clean.
    await reminderHourInput.fill("");
    await reminderHourInput.fill(originalHour);
    await expect(reminderHourInput).toHaveValue(originalHour);
    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(
      page.getByText("Clinic settings updated successfully.").first()
    ).toBeVisible({ timeout: 15_000 });

    // Owner cannot deactivate themselves from the staff table.
    const selfRow = page
      .getByRole("row")
      .filter({ hasText: "Dr. Karim Mansour (Demo)" });
    await expect(selfRow.getByRole("button", { name: "Deactivate" })).toBeDisabled();

    // Sign out cleanly from the account menu.
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/en\/sign-in/, { timeout: 15_000 });
  });

  test("ignores external next redirect and enforces Desk role restriction on /settings (AC-2, AC-4, AC-8)", async ({
    page,
  }) => {
    await page.goto("/en/sign-in?next=https://evil.example");

    await page.getByLabel("Work email").fill(DEMO_DESK_EMAIL);
    await page.getByLabel("Password").fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveURL(/\/en\/desk/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Reception Desk" })).toBeVisible();

    // Sidebar hides Clinic Settings for default Desk staff.
    await expect(
      page.getByRole("navigation").getByRole("link", { name: "Clinic Settings" })
    ).toHaveCount(0);

    // Direct navigation to /en/settings shows Access restricted with zero staff table exposed.
    await page.goto("/en/settings");
    await expect(page.getByText("Access restricted")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Back to Reception Desk" })
    ).toBeVisible();

    // Sign out cleanly.
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/en\/sign-in/, { timeout: 15_000 });
  });
});
