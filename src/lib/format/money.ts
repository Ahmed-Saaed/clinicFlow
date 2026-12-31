import type { AppLocale } from "@/i18n/routing";

export interface EgpFormatParts {
  /** Whether the amount is strictly negative. */
  isNegative: boolean;
  /** Unsigned grouped numeric text with smart decimals (e.g. "1,250" or "120.50"). */
  unsignedNumeric: string;
  /** Signed numeric text with prefix minus (e.g. "-120.50"). */
  signedNumeric: string;
  /** Normalized uppercase currency code or Arabic EGP label ("ج.م" or "EGP"). */
  currencyLabel: string;
  /** Whether currency is EGP. */
  isEgp: boolean;
  /** Full formatted string (e.g. "1,250 ج.م", "-120.50 ج.م", "EGP 1,250", "-EGP 120.50"). */
  formatted: string;
}

const WHOLE_NUMBER_FORMATTER = new Intl.NumberFormat("en-US", {
  useGrouping: true,
  maximumFractionDigits: 0,
});

/**
 * Formats integer currency minor units (such as EGP piasters) into structured parts
 * using pure integer division and modulo so floating point rounding never occurs.
 *
 * Rules:
 * - Throws `RangeError` if `amountMinor` is not a safe integer.
 * - Uses comma thousands grouping with Western digits (`0`-`9`).
 * - Omits `.00` when the minor remainder is zero; otherwise always shows 2 decimals.
 * - Uses `ج.م` in Arabic and `EGP` in English; non-EGP currencies use their ISO code.
 */
export function formatEgpParts(
  amountMinor: number,
  locale: AppLocale,
  currency = "EGP"
): EgpFormatParts {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new RangeError("amountMinor must be a safe integer in minor units.");
  }

  const normalizedCurrency = currency.trim().toUpperCase() || "EGP";
  const isEgp = normalizedCurrency === "EGP";
  const isNegative = amountMinor < 0;
  const absMinor = Math.abs(amountMinor);

  const whole = Math.trunc(absMinor / 100);
  const fraction = absMinor % 100;

  const groupedWhole = WHOLE_NUMBER_FORMATTER.format(whole);
  const unsignedNumeric =
    fraction === 0
      ? groupedWhole
      : `${groupedWhole}.${String(fraction).padStart(2, "0")}`;
  const signedNumeric = `${isNegative ? "-" : ""}${unsignedNumeric}`;

  if (isEgp && locale === "ar") {
    return {
      isNegative,
      unsignedNumeric,
      signedNumeric,
      currencyLabel: "ج.م",
      isEgp: true,
      formatted: `${signedNumeric} ج.م`,
    };
  }

  const currencyLabel = isEgp ? "EGP" : normalizedCurrency;
  return {
    isNegative,
    unsignedNumeric,
    signedNumeric,
    currencyLabel,
    isEgp,
    formatted: `${isNegative ? "-" : ""}${currencyLabel} ${unsignedNumeric}`,
  };
}

/**
 * Formats integer currency minor units into a display string for ClinicFlow.
 */
export function formatEgp(
  amountMinor: number,
  locale: AppLocale,
  currency = "EGP"
): string {
  return formatEgpParts(amountMinor, locale, currency).formatted;
}
