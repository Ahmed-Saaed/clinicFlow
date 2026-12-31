import { createHmac } from "node:crypto";
import { getTombstoneHmacSecret } from "@/server/lib/env";
import { ValidationError } from "@/server/lib/errors";

// Strict E.164 format: leading `+`, non-zero country code digit, 8 to 15 digits total.
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

// Common formatting punctuation and Unicode bidi control marks pasted from spreadsheets or WhatsApp.
const STRIPPABLE_CHARS_PATTERN = /[\s\-().\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Converts Arabic-Indic digits (٠-٩) and Extended Arabic-Indic digits (۰-۹)
 * into standard ASCII digits (0-9).
 */
function toAsciiDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (char) => String(char.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (char) => String(char.charCodeAt(0) - 0x06f0));
}

/**
 * Normalizes a raw phone number string into canonical E.164 format.
 *
 * Supports Egyptian local mobile numbers (`01...` -> `+201...`), international
 * `00` prefixes (`0020...` -> `+20...`), Arabic-Indic numerals, and pasted spaces
 * or dashes. Rejects malformed `+200...` numbers and any non-E.164 value with
 * ValidationError (never echoing raw phone PII in the error message).
 */
export function normalizePhoneE164(raw: string, defaultCountry: "EG" = "EG"): string {
  const cleaned = toAsciiDigits(raw).replace(STRIPPABLE_CHARS_PATTERN, "");

  if (cleaned.length === 0) {
    throw new ValidationError("Phone number is required.");
  }

  let normalized = cleaned;

  // Turn international dialing prefix `00` into `+`.
  if (normalized.startsWith("00")) {
    normalized = `+${normalized.slice(2)}`;
  }

  // Explicitly reject Egyptian numbers that accidentally keep the trunk `0` after `+20`.
  if (normalized.startsWith("+200")) {
    throw new ValidationError(
      "Invalid Egyptian phone number format (unexpected leading zero after +20)."
    );
  }

  // Convert local Egyptian mobile format (11 digits starting with `01`) to `+201...`.
  if (defaultCountry === "EG" && normalized.startsWith("01")) {
    if (!/^01\d{9}$/.test(normalized)) {
      throw new ValidationError("Invalid Egyptian mobile phone number length.");
    }
    normalized = `+20${normalized.slice(1)}`;
  }

  if (!E164_PATTERN.test(normalized)) {
    throw new ValidationError(
      "Phone number could not be normalized to valid E.164 format."
    );
  }

  return normalized;
}

/**
 * Computes a clinic-scoped, keyed HMAC-SHA256 lowercase hex digest for a
 * normalized E.164 phone number.
 *
 * Stored in `phone_tombstones` so deleted or permanently opted-out numbers stay
 * blocked on future imports without retaining raw phone PII.
 */
export function hashPhoneForTombstone(clinicId: string, phoneE164: string): string {
  if (clinicId.trim().length === 0) {
    throw new ValidationError("Clinic ID is required to hash a phone tombstone.");
  }

  if (!E164_PATTERN.test(phoneE164)) {
    throw new ValidationError(
      "Phone number must be in normalized E.164 format before hashing."
    );
  }

  const secretHex = getTombstoneHmacSecret();
  return createHmac("sha256", Buffer.from(secretHex, "hex"))
    .update(`${clinicId}:${phoneE164}`, "utf8")
    .digest("hex");
}
