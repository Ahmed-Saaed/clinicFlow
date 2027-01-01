import { describe, expect, it } from "vitest";
import {
  buildExcelSafeCsv,
  escapeCsvCell,
  isValidCalendarDate,
  MESSAGE_LOG_CSV_HEADERS,
  resolveMeasurementDateRange,
} from "@/server/services/measurement.service";

describe("measurement date validation and Excel-safe CSV utilities", () => {
  it("validates strict YYYY-MM-DD calendar dates and rejects impossible dates", () => {
    expect(isValidCalendarDate("2027-01-01")).toBe(true);
    expect(isValidCalendarDate("2024-02-29")).toBe(true);
    expect(isValidCalendarDate("2027-02-29")).toBe(false);
    expect(isValidCalendarDate("2027-02-30")).toBe(false);
    expect(isValidCalendarDate("2027-13-01")).toBe(false);
    expect(isValidCalendarDate("01/01/2027")).toBe(false);
  });

  it("defaults to the last 7 Cairo days and rejects inverted or > 366 day ranges", () => {
    const fixedNow = new Date("2027-01-10T10:00:00.000Z");
    const defaultRange = resolveMeasurementDateRange({}, "Africa/Cairo", fixedNow);

    expect(defaultRange.from).toBe("2027-01-04");
    expect(defaultRange.to).toBe("2027-01-10");
    expect(defaultRange.days).toBe(7);

    expect(() =>
      resolveMeasurementDateRange(
        { from: "2027-01-12", to: "2027-01-10" },
        "Africa/Cairo",
        fixedNow
      )
    ).toThrow(/on or before/i);

    expect(() =>
      resolveMeasurementDateRange(
        { from: "2026-01-01", to: "2027-01-10" },
        "Africa/Cairo",
        fixedNow
      )
    ).toThrow(/366/);
  });

  it("neutralizes Excel formula prefixes including leading whitespace and preserves RFC 4180 quoting", () => {
    expect(escapeCsvCell("=CMD()")).toBe("'=CMD()");
    expect(escapeCsvCell("  =CMD()")).toBe("'  =CMD()");
    expect(escapeCsvCell("+201001234567")).toBe("'+201001234567");
    expect(escapeCsvCell("-100")).toBe("'-100");
    expect(escapeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCsvCell("\t=1+1")).toBe("'\t=1+1");
    expect(escapeCsvCell('Hello, "Cairo"')).toBe('"Hello, ""Cairo"""');
    expect(escapeCsvCell("سارة علي")).toBe("سارة علي");
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(true)).toBe("true");
  });

  it("builds UTF-8 BOM CRLF CSV output with all 15 fixed English headers", () => {
    expect(MESSAGE_LOG_CSV_HEADERS).toHaveLength(15);

    const csv = buildExcelSafeCsv(MESSAGE_LOG_CSV_HEADERS, [
      [
        "2027-01-01 18:00:00",
        "2027-01-01T16:00:00.000Z",
        "INBOUND",
        "TEXT_REPLY",
        "سارة علي",
        "+201001234567",
        "2027-01-02 10:00:00",
        "appointment_reminder",
        "v1",
        "READ",
        "",
        " =CMD()",
        true,
        "wamid.1",
        "evt.1",
      ],
    ]);

    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.includes("\r\n")).toBe(true);
    expect(csv).toContain("'+201001234567");
    expect(csv).toContain("' =CMD()");
    expect(csv).toContain("سارة علي");
  });
});
