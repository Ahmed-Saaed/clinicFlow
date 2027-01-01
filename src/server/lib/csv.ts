import { ValidationError } from "@/server/lib/errors";

/**
 * Maximum number of data rows accepted in a single CSV import batch.
 * Keeps transactions fast and prevents accidental huge uploads on serverless routes.
 */
export const MAX_CSV_IMPORT_ROWS = 500;

/**
 * Maximum raw CSV payload size in characters (~1 MB of UTF-8 text).
 */
export const MAX_CSV_TEXT_LENGTH = 1_000_000;

/**
 * Canonical column keys supported for clinic appointment CSV imports.
 */
export type AppointmentCsvColumn =
  | "patientName"
  | "patientPhone"
  | "date"
  | "time"
  | "startsAt"
  | "endsAt"
  | "durationMinutes"
  | "doctorName"
  | "branchName"
  | "preferredLocale"
  | "operationalNotes";

/**
 * One parsed raw row from an uploaded appointment CSV file.
 * `rowNumber` is 1-based matching Excel / Google Sheets (header is row 1, first data row is row 2).
 */
export interface ParsedAppointmentCsvRow {
  rowNumber: number;
  patientName: string;
  patientPhone: string;
  date: string;
  time: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: string;
  doctorName: string;
  branchName: string;
  preferredLocale: string;
  operationalNotes: string;
}

export interface ParsedAppointmentCsv {
  headers: string[];
  mappedColumns: Partial<Record<AppointmentCsvColumn, string>>;
  rows: ParsedAppointmentCsvRow[];
}

/**
 * Forgiving header alias lookup table covering both English and Arabic Excel exports.
 * All aliases are normalized with `normalizeHeaderKey()` before matching.
 */
const HEADER_ALIASES: Readonly<Record<string, AppointmentCsvColumn>> = {
  // Patient name
  patientname: "patientName",
  patient: "patientName",
  name: "patientName",
  fullname: "patientName",
  clientname: "patientName",
  اسمالعميل: "patientName",
  اسماالمريض: "patientName",
  اسممريض: "patientName",
  اسمالمريض: "patientName",
  الاسم: "patientName",
  الاسمالرباعي: "patientName",
  المريض: "patientName",

  // Patient phone
  phone: "patientPhone",
  phonenumber: "patientPhone",
  patientphone: "patientPhone",
  mobile: "patientPhone",
  mobilenumber: "patientPhone",
  whatsapp: "patientPhone",
  whatsappnumber: "patientPhone",
  tel: "patientPhone",
  الهاتف: "patientPhone",
  رقمالجوال: "patientPhone",
  رقمالهاتف: "patientPhone",
  رقمالموبايل: "patientPhone",
  الموبايل: "patientPhone",
  موبايل: "patientPhone",
  واتساب: "patientPhone",
  تليفون: "patientPhone",

  // Date
  date: "date",
  appointmentdate: "date",
  day: "date",
  visitdate: "date",
  التاريخ: "date",
  تاريخالموعد: "date",
  اليوم: "date",

  // Time
  time: "time",
  starttime: "time",
  appointmenttime: "time",
  visittime: "time",
  الوقت: "time",
  وقتاالموعد: "time",
  وقتالموعد: "time",
  الساعة: "time",

  // Combined start timestamp
  startsat: "startsAt",
  start: "startsAt",
  datetime: "startsAt",
  appointmentdatetime: "startsAt",
  الموعد: "startsAt",
  تاريخووقت: "startsAt",

  // End time / duration
  endsat: "endsAt",
  endtime: "endsAt",
  وقتاالانتهاء: "endsAt",
  وقتالنهاية: "endsAt",
  duration: "durationMinutes",
  durationminutes: "durationMinutes",
  minutes: "durationMinutes",
  المدة: "durationMinutes",

  // Doctor
  doctor: "doctorName",
  doctorname: "doctorName",
  practitioner: "doctorName",
  physician: "doctorName",
  الطبيب: "doctorName",
  الدكتور: "doctorName",
  اسمالمعالج: "doctorName",
  اسمالطبيب: "doctorName",

  // Branch
  branch: "branchName",
  branchname: "branchName",
  location: "branchName",
  clinicbranch: "branchName",
  الفرع: "branchName",

  // Preferred locale
  locale: "preferredLocale",
  language: "preferredLocale",
  preferredlocale: "preferredLocale",
  lang: "preferredLocale",
  اللغة: "preferredLocale",

  // Operational notes (never clinical)
  notes: "operationalNotes",
  operationalnotes: "operationalNotes",
  note: "operationalNotes",
  remarks: "operationalNotes",
  ملاحظات: "operationalNotes",
  ملاحظاتتشغيلية: "operationalNotes",
};

/**
 * Normalizes a CSV column header for forgiving alias matching:
 * trims whitespace, strips BOM, lowercases Latin letters, and removes spaces,
 * underscores, hyphens, and punctuation.
 */
function normalizeHeaderKey(header: string): string {
  return header
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_\-./()]+/g, "");
}

/**
 * Parses RFC 4180 CSV text into raw string rows.
 *
 * Handles:
 * - UTF-8 BOM (`\uFEFF`) emitted by Microsoft Excel for Arabic CSV exports
 * - CRLF (`\r\n`) and LF (`\n`) line endings
 * - Quoted fields containing commas, newlines, or escaped double quotes (`""`)
 * - Semicolon delimiter fallback when the header line uses `;` instead of `,`
 *   (common in European/Middle-East regional Excel exports)
 */
export function parseRawCsvMatrix(csvText: string): string[][] {
  if (csvText.length > MAX_CSV_TEXT_LENGTH) {
    throw new ValidationError("CSV file exceeds the 1 MB upload limit.");
  }

  // Strip leading UTF-8 BOM if present.
  const input = csvText.replace(/^\uFEFF/, "");

  // Detect delimiter from the first non-empty line (comma by default; semicolon if no commas).
  const firstLine = input.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = !firstLine.includes(",") && firstLine.includes(";") ? ";" : ",";

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    const nextChar = input[i + 1];

    if (inQuotes) {
      if (char === '"') {
        if (nextChar === '"') {
          // Escaped quote inside a quoted field.
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += char;
      }
      continue;
    }

    if (char === '"' && currentField.length === 0) {
      inQuotes = true;
      continue;
    }

    if (char === delimiter) {
      currentRow.push(currentField.trim());
      currentField = "";
      continue;
    }

    if (char === "\r" && nextChar === "\n") {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
      i += 1;
      continue;
    }

    if (char === "\n" || char === "\r") {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
      continue;
    }

    currentField += char;
  }

  if (inQuotes) {
    throw new ValidationError("CSV contains an unclosed quoted field.");
  }

  // Push the final field/row if there is remaining content.
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Parses an appointment CSV string into normalized row objects using forgiving
 * English and Arabic column header aliases.
 */
export function parseAppointmentCsv(csvText: string): ParsedAppointmentCsv {
  const matrix = parseRawCsvMatrix(csvText);
  if (matrix.length === 0) {
    throw new ValidationError("CSV file is empty.");
  }

  const headerRow = matrix[0]!;
  const headers = headerRow.map((cell) => cell.trim());

  const columnIndexMap = new Map<AppointmentCsvColumn, number>();
  const mappedColumns: Partial<Record<AppointmentCsvColumn, string>> = {};

  headers.forEach((rawHeader, index) => {
    const normalized = normalizeHeaderKey(rawHeader);
    const mapped = HEADER_ALIASES[normalized];
    if (mapped && !columnIndexMap.has(mapped)) {
      columnIndexMap.set(mapped, index);
      mappedColumns[mapped] = rawHeader;
    }
  });

  // Require at minimum: patient name, phone, and either (date + time) or startsAt.
  const hasName = columnIndexMap.has("patientName");
  const hasPhone = columnIndexMap.has("patientPhone");
  const hasDateAndTime = columnIndexMap.has("date") && columnIndexMap.has("time");
  const hasStartsAt = columnIndexMap.has("startsAt");

  if (!hasName || !hasPhone || (!hasDateAndTime && !hasStartsAt)) {
    throw new ValidationError(
      "CSV header must include patient name, phone, and either date + time or starts_at columns."
    );
  }

  const readCell = (row: string[], key: AppointmentCsvColumn): string => {
    const idx = columnIndexMap.get(key);
    if (idx === undefined) {
      return "";
    }
    return (row[idx] ?? "").trim();
  };

  const rows: ParsedAppointmentCsvRow[] = [];

  for (let i = 1; i < matrix.length; i += 1) {
    const rawRow = matrix[i]!;
    // Skip completely blank lines without losing the spreadsheet row number.
    const isBlank = rawRow.every((cell) => cell.trim().length === 0);
    if (isBlank) {
      continue;
    }

    rows.push({
      rowNumber: i + 1,
      patientName: readCell(rawRow, "patientName"),
      patientPhone: readCell(rawRow, "patientPhone"),
      date: readCell(rawRow, "date"),
      time: readCell(rawRow, "time"),
      startsAt: readCell(rawRow, "startsAt"),
      endsAt: readCell(rawRow, "endsAt"),
      durationMinutes: readCell(rawRow, "durationMinutes"),
      doctorName: readCell(rawRow, "doctorName"),
      branchName: readCell(rawRow, "branchName"),
      preferredLocale: readCell(rawRow, "preferredLocale"),
      operationalNotes: readCell(rawRow, "operationalNotes"),
    });

    if (rows.length > MAX_CSV_IMPORT_ROWS) {
      throw new ValidationError(
        `CSV import is limited to ${MAX_CSV_IMPORT_ROWS} rows per upload.`
      );
    }
  }

  if (rows.length === 0) {
    throw new ValidationError("CSV file has a header row but no appointment rows.");
  }

  return {
    headers,
    mappedColumns,
    rows,
  };
}
