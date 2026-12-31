import { afterEach, describe, expect, it } from "vitest";
import { resetServerEnvCache } from "@/server/lib/env";
import { EnvError, ValidationError } from "@/server/lib/errors";
import { hashPhoneForTombstone, normalizePhoneE164 } from "@/server/lib/phone";
import { toClinicLocalDate } from "@/server/lib/time";

describe("normalizePhoneE164", () => {
  it("normalizes Egyptian local mobile numbers into E.164", () => {
    expect(normalizePhoneE164("01012345678")).toBe("+201012345678");
    expect(normalizePhoneE164("011 2345-6789")).toBe("+201123456789");
    expect(normalizePhoneE164("(012) 3456.7890")).toBe("+201234567890");
  });

  it("converts Arabic-Indic digits and 00 international prefixes", () => {
    expect(normalizePhoneE164("٠١٠١٢٣٤٥٦٧٨")).toBe("+201012345678");
    expect(normalizePhoneE164("0020 101 234 5678")).toBe("+201012345678");
    expect(normalizePhoneE164("\u200E+20 155 123 4567\u200F")).toBe("+201551234567");
  });

  it("rejects malformed +200 numbers and invalid inputs without echoing PII", () => {
    expect(() => normalizePhoneE164("+2001012345678")).toThrow(ValidationError);
    expect(() => normalizePhoneE164("010123")).toThrow(ValidationError);
    expect(() => normalizePhoneE164("not-a-phone")).toThrow(ValidationError);

    try {
      normalizePhoneE164("+2001099998888");
      expect.fail("Expected ValidationError");
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).message).not.toContain("1099998888");
    }
  });
});

describe("hashPhoneForTombstone", () => {
  const originalSecret = process.env.TOMBSTONE_HMAC_SECRET;
  const validHexSecret = "a".repeat(64);

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.TOMBSTONE_HMAC_SECRET;
    } else {
      process.env.TOMBSTONE_HMAC_SECRET = originalSecret;
    }
    resetServerEnvCache();
  });

  it("produces deterministic clinic-scoped lowercase hex HMAC-SHA256 digests", () => {
    process.env.TOMBSTONE_HMAC_SECRET = validHexSecret;
    resetServerEnvCache();

    const hashA1 = hashPhoneForTombstone("clinic-a", "+201012345678");
    const hashA2 = hashPhoneForTombstone("clinic-a", "+201012345678");
    const hashB = hashPhoneForTombstone("clinic-b", "+201012345678");

    expect(hashA1).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA1).toBe(hashA2);
    expect(hashA1).not.toBe(hashB);
  });

  it("throws EnvError when TOMBSTONE_HMAC_SECRET is missing or too short", () => {
    delete process.env.TOMBSTONE_HMAC_SECRET;
    resetServerEnvCache();
    expect(() => hashPhoneForTombstone("clinic-a", "+201012345678")).toThrow(EnvError);

    process.env.TOMBSTONE_HMAC_SECRET = "abcd1234";
    resetServerEnvCache();
    expect(() => hashPhoneForTombstone("clinic-a", "+201012345678")).toThrow(EnvError);
  });

  it("throws ValidationError if phone is not already normalized E.164", () => {
    process.env.TOMBSTONE_HMAC_SECRET = validHexSecret;
    resetServerEnvCache();

    expect(() => hashPhoneForTombstone("clinic-a", "01012345678")).toThrow(
      ValidationError
    );
  });
});

describe("toClinicLocalDate", () => {
  it("maps UTC timestamps across the Africa/Cairo midnight boundary accurately", () => {
    // 2026-12-31T22:30:00Z is 2027-01-01 00:30 in Africa/Cairo (UTC+2 winter).
    const cairoDate = toClinicLocalDate(new Date("2026-12-31T22:30:00.000Z"));
    expect(cairoDate.toISOString()).toBe("2027-01-01T00:00:00.000Z");

    // 2026-12-31T21:30:00Z is 2026-12-31 23:30 in Africa/Cairo (still Dec 31).
    const sameDay = toClinicLocalDate(new Date("2026-12-31T21:30:00.000Z"));
    expect(sameDay.toISOString()).toBe("2026-12-31T00:00:00.000Z");
  });

  it("throws ValidationError for invalid dates", () => {
    expect(() => toClinicLocalDate(new Date("invalid"))).toThrow(ValidationError);
  });
});
