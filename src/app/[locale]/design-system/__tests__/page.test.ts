import { afterEach, describe, expect, it, vi } from "vitest";

const notFoundMock = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
}));

vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
}));

vi.mock("@/components/design-system/design-system-showcase", () => ({
  DesignSystemShowcase: () => null,
}));

import DesignSystemPage from "@/app/[locale]/design-system/page";

describe("DesignSystemPage production guard", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    vi.stubEnv("NODE_ENV", originalNodeEnv ?? "test");
    notFoundMock.mockClear();
  });

  it("calls notFound() when NODE_ENV is production", async () => {
    vi.stubEnv("NODE_ENV", "production");

    await expect(
      DesignSystemPage({ params: Promise.resolve({ locale: "ar" }) })
    ).rejects.toThrow("NEXT_NOT_FOUND");

    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });

  it("renders normally outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await DesignSystemPage({
      params: Promise.resolve({ locale: "ar" }),
    });

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(result).toBeTruthy();
  });
});
