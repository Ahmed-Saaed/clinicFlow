import { afterEach, describe, expect, it } from "vitest";
import { getServerEnv, resetServerEnvCache } from "@/server/lib/env";
import { getOrCreateRequestId, jsonErrorResponse } from "@/server/lib/http";
import { formatInCairo } from "@/server/lib/time";

/**
 * Starter unit tests confirming Vitest runs cleanly against ClinicFlow's
 * core server utilities (lazy env validation, Cairo timezone formatting,
 * and standard API error envelopes).
 */
describe("server infrastructure helpers", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    // Restore original environment and clear cache after every test.
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
    resetServerEnvCache();
  });

  it("validates DATABASE_URL lazily and throws a clear error when missing", () => {
    delete process.env.DATABASE_URL;
    resetServerEnvCache();

    expect(() => getServerEnv()).toThrow(/DATABASE_URL/);
  });

  it("returns validated env defaults when DATABASE_URL is provided", () => {
    process.env.DATABASE_URL =
      "postgresql://clinicflow:clinicflow@localhost:5432/clinicflow";
    resetServerEnvCache();

    const env = getServerEnv();
    expect(env.DATABASE_URL).toContain("clinicflow");
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("formats UTC timestamps into Africa/Cairo time", () => {
    // 2026-01-15T16:00:00.000Z is winter in Egypt (UTC+2) => 06:00 PM Cairo.
    const formatted = formatInCairo("2026-01-15T16:00:00.000Z");
    expect(formatted).toBe("2026-01-15 06:00 PM");
  });

  it("builds standard API error envelopes with an x-request-id header", async () => {
    const requestId = getOrCreateRequestId();
    const response = jsonErrorResponse({
      code: "BAD_REQUEST",
      message: "Invalid input",
      status: 400,
      requestId,
    });

    expect(response.status).toBe(400);
    expect(response.headers.get("x-request-id")).toBe(requestId);

    const payload = (await response.json()) as {
      error: { code: string; message: string; requestId: string };
    };
    expect(payload).toEqual({
      error: {
        code: "BAD_REQUEST",
        message: "Invalid input",
        requestId,
      },
    });
  });
});
