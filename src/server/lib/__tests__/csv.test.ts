import { describe, expect, it } from "vitest";
import {
  MAX_CSV_IMPORT_ROWS,
  parseAppointmentCsv,
  parseRawCsvMatrix,
} from "@/server/lib/csv";
import {
  addDaysToCairoDateString,
  getCairoDayBounds,
  getTodayCairoDateString,
  parseCairoDateTime,
  parseFlexibleCairoDateTime,
} from "@/server/lib/time";

describe("CSV parser and appointment row mapping", () => {
  it("parses English CSV with UTF-8 BOM, quoted commas, and escaped quotes", () => {
    const csv = [
      "\uFEFFpatient_name,phone,date,time,doctor,branch,notes",
      '"Mariam, Hassan",01001234567,2027-01-15,14:30,Dr. Karim,"Maadi ""Main""",Prefers afternoon',
    ].join("\r\n");

    const parsed = parseAppointmentCsv(csv);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({
      rowNumber: 2,
      patientName: "Mariam, Hassan",
      patientPhone: "01001234567",
      date: "2027-01-15",
      time: "14:30",
      doctorName: "Dr. Karim",
      branchName: 'Maadi "Main"',
      operationalNotes: "Prefers afternoon",
    });
  });

  it("parses Arabic Excel headers and semicolon-delimited CSV", () => {
    const csv = [
      "اسم المريض;رقم الهاتف;التاريخ;الوقت;الطبيب;الفرع",
      "سارة علي;٠١٢٢٣٣٣٤٤٥٥;15/01/2027;02:30 م;د. نادية;مدينة نصر",
    ].join("\n");

    const parsed = parseAppointmentCsv(csv);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({
      rowNumber: 2,
      patientName: "سارة علي",
      patientPhone: "٠١٢٢٣٣٣٤٤٥٥",
      date: "15/01/2027",
      time: "02:30 م",
      doctorName: "د. نادية",
      branchName: "مدينة نصر",
    });
  });

  it("skips blank lines while preserving original spreadsheet row numbers", () => {
    const csv = [
      "patient_name,phone,starts_at",
      "Ahmed Ali,01001234567,2027-01-15 10:00",
      "",
      "   ,  ,  ",
      "Mona Adel,01112223344,2027-01-15 11:00",
    ].join("\n");

    const parsed = parseAppointmentCsv(csv);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.rowNumber).toBe(2);
    expect(parsed.rows[1]?.rowNumber).toBe(5);
  });

  it("rejects empty CSV, header-only CSV, and uploads exceeding the row limit", () => {
    expect(() => parseAppointmentCsv("")).toThrow(/empty/i);
    expect(() => parseAppointmentCsv("patient_name,phone,date,time\n")).toThrow(
      /no appointment rows/i
    );

    const tooManyRows = [
      "patient_name,phone,date,time",
      ...Array.from(
        { length: MAX_CSV_IMPORT_ROWS + 1 },
        (_, i) => `Patient ${i},01001234567,2027-01-15,10:00`
      ),
    ].join("\n");
    expect(() => parseAppointmentCsv(tooManyRows)).toThrow(/limited to 500/i);
  });

  it("rejects CSV missing required columns", () => {
    expect(() => parseAppointmentCsv("patient_name,date\nAhmed,2027-01-15")).toThrow(
      /patient name, phone/i
    );
  });

  it("rejects unclosed quoted fields", () => {
    expect(() => parseRawCsvMatrix('a,b\n"unclosed,2')).toThrow(/unclosed/i);
  });
});

describe("Cairo date and time parsing", () => {
  it("converts Africa/Cairo winter time (UTC+2) to UTC accurately", () => {
    const utc = parseCairoDateTime("2027-01-15", "14:30");
    expect(utc.toISOString()).toBe("2027-01-15T12:30:00.000Z");
  });

  it("handles 12:00 AM and 12:00 PM boundaries correctly in Cairo time", () => {
    expect(parseCairoDateTime("2027-01-15", "12:00 AM").toISOString()).toBe(
      "2027-01-14T22:00:00.000Z"
    );
    expect(parseCairoDateTime("2027-01-15", "12:00 PM").toISOString()).toBe(
      "2027-01-15T10:00:00.000Z"
    );
  });

  it("supports DD/MM/YYYY dates, Arabic-Indic digits, and Arabic 12-hour meridiem", () => {
    const utc = parseCairoDateTime("١٥/٠١/٢٠٢٧", "٠٢:٣٠ م");
    expect(utc.toISOString()).toBe("2027-01-15T12:30:00.000Z");
  });

  it("rejects impossible calendar dates and out-of-range times", () => {
    expect(() => parseCairoDateTime("2027-02-30", "10:00")).toThrow(
      /invalid calendar date/i
    );
    expect(() => parseCairoDateTime("2027-01-15", "25:00")).toThrow(
      /between 0 and 23/i
    );
    expect(() => parseCairoDateTime("2027-01-15", "13:00 PM")).toThrow(
      /between 1 and 12/i
    );
  });

  it("parses combined local date-time and ISO timestamps", () => {
    expect(parseFlexibleCairoDateTime("2027-01-15 09:00 AM").toISOString()).toBe(
      "2027-01-15T07:00:00.000Z"
    );
    expect(
      parseFlexibleCairoDateTime("2027-01-15T14:30:00+02:00").toISOString()
    ).toBe("2027-01-15T12:30:00.000Z");
  });

  it("computes accurate UTC day bounds and Cairo date rollover across UTC midnight", () => {
    const { startUtc, endUtcExclusive } = getCairoDayBounds("2027-01-15");
    expect(startUtc.toISOString()).toBe("2027-01-14T22:00:00.000Z");
    expect(endUtcExclusive.toISOString()).toBe("2027-01-15T22:00:00.000Z");

    // 22:30 UTC on Jan 15 is 00:30 on Jan 16 in Africa/Cairo (UTC+2).
    const afterCairoMidnightUtc = new Date("2027-01-15T22:30:00.000Z");
    expect(getTodayCairoDateString(afterCairoMidnightUtc)).toBe("2027-01-16");
    expect(addDaysToCairoDateString("2027-01-31", 1)).toBe("2027-02-01");
  });
});
