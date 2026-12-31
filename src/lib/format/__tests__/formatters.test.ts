import { describe, expect, it } from "vitest";
import { formatEgp, formatEgpParts } from "@/lib/format/money";
import { formatPhoneDisplay } from "@/lib/format/phone";
import {
  CLINIC_TIMEZONE,
  formatCairoTime,
  formatCairoTimeParts,
} from "@/lib/format/time";

describe("Africa/Cairo time formatter", () => {
  it("exports the canonical Africa/Cairo timezone", () => {
    expect(CLINIC_TIMEZONE).toBe("Africa/Cairo");
  });

  it("formats summer DST UTC timestamps into Cairo 12-hour Arabic and English strings", () => {
    // 2026-07-15T15:30:00Z is 18:30 (6:30 PM) in Africa/Cairo (UTC+3 DST)
    const utc = "2026-07-15T15:30:00Z";

    expect(formatCairoTime(utc, "ar", "time")).toBe("6:30 م");
    expect(formatCairoTime(utc, "ar", "date")).toBe("15 يوليو 2026");
    expect(formatCairoTime(utc, "ar", "dateTime")).toBe("15 يوليو 2026، 6:30 م");

    expect(formatCairoTime(utc, "en", "time")).toBe("6:30 pm");
    expect(formatCairoTime(utc, "en", "date")).toBe("15 Jul 2026");
    expect(formatCairoTime(utc, "en", "dateTime")).toBe("15 Jul 2026, 6:30 pm");
  });

  it("formats winter standard time and midnight rollover cleanly with ASCII spaces", () => {
    // 2026-01-15T07:05:00Z is 09:05 AM in Africa/Cairo (UTC+2)
    expect(formatCairoTime("2026-01-15T07:05:00Z", "ar", "time")).toBe("9:05 ص");
    expect(formatCairoTime("2026-01-15T07:05:00Z", "en", "time")).toBe("9:05 am");

    // 2026-01-15T22:00:00Z rolls into 2026-01-16 00:00 (12:00 AM) in Cairo
    const midnight = formatCairoTimeParts("2026-01-15T22:00:00Z", "en", "dateTime");
    expect(midnight.formatted).toBe("16 Jan 2026, 12:00 am");
    expect(midnight.formatted).not.toMatch(/[\u00A0\u202F]/);
  });

  it("throws RangeError on invalid dates", () => {
    expect(() => formatCairoTime("not-a-date", "ar")).toThrow(RangeError);
    expect(() => formatCairoTime(new Date("invalid"), "en")).toThrow(RangeError);
  });
});

describe("EGP integer minor-unit formatter", () => {
  it("formats whole and fractional EGP amounts with smart decimals and comma grouping", () => {
    expect(formatEgp(125000, "ar")).toBe("1,250 ج.م");
    expect(formatEgp(125000, "en")).toBe("EGP 1,250");

    expect(formatEgp(-12050, "ar")).toBe("-120.50 ج.م");
    expect(formatEgp(-12050, "en")).toBe("-EGP 120.50");

    expect(formatEgp(0, "ar")).toBe("0 ج.م");
    expect(formatEgp(0, "en")).toBe("EGP 0");

    expect(formatEgp(5, "ar")).toBe("0.05 ج.م");
    expect(formatEgp(5, "en")).toBe("EGP 0.05");
  });

  it("uses ISO currency codes for non-EGP amounts", () => {
    expect(formatEgp(12050, "en", "USD")).toBe("USD 120.50");
    expect(formatEgp(-12050, "en", "USD")).toBe("-USD 120.50");
    expect(formatEgp(12050, "ar", "USD")).toBe("USD 120.50");
  });

  it("exposes structured numeric parts for UAX #9 bidi isolation", () => {
    const parts = formatEgpParts(-12050, "ar");
    expect(parts.signedNumeric).toBe("-120.50");
    expect(parts.currencyLabel).toBe("ج.م");
  });

  it("rejects non-integer or NaN inputs", () => {
    expect(() => formatEgp(12.5, "ar")).toThrow(RangeError);
    expect(() => formatEgp(Number.NaN, "en")).toThrow(RangeError);
  });
});

describe("Egyptian phone display formatter", () => {
  it("formats Egyptian mobile and landline E.164 numbers cleanly", () => {
    expect(formatPhoneDisplay("+201001234567")).toBe("+20 100 123 4567");
    expect(formatPhoneDisplay("  +201001234567  ")).toBe("+20 100 123 4567");
    expect(formatPhoneDisplay("+20223456789")).toBe("+20 2 2345 6789");
  });

  it("returns non-Egyptian or unrecognized phone strings trimmed and unchanged", () => {
    expect(formatPhoneDisplay("+447700900123")).toBe("+447700900123");
    expect(formatPhoneDisplay("  0100-123  ")).toBe("0100-123");
    expect(formatPhoneDisplay("   ")).toBe("");
  });
});
