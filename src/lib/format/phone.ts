/**
 * Formats an E.164 phone number for human-readable UI display.
 *
 * Egyptian mobile numbers (`+201XXXXXXXXX`) format as `+20 100 123 4567`.
 * Egyptian landline numbers (`+202XXXXXXXX` or `+203XXXXXXX`) format with
 * spaces around the area code. Non-Egyptian or unrecognized strings are
 * returned trimmed and unchanged so callers never crash.
 */
export function formatPhoneDisplay(phoneE164: string): string {
  const trimmed = phoneE164.trim();
  if (!trimmed) {
    return "";
  }

  // Egyptian mobile: +20 followed by 10 digits starting with 1 (e.g. +201001234567)
  const egyptMobile = /^\+20(1\d{2})(\d{3})(\d{4})$/.exec(trimmed);
  if (egyptMobile) {
    return `+20 ${egyptMobile[1]} ${egyptMobile[2]} ${egyptMobile[3]}`;
  }

  // Egyptian Cairo/Giza landline: +20 2 XXXX XXXX
  const egyptCairoLandline = /^\+20(2)(\d{4})(\d{4})$/.exec(trimmed);
  if (egyptCairoLandline) {
    return `+20 ${egyptCairoLandline[1]} ${egyptCairoLandline[2]} ${egyptCairoLandline[3]}`;
  }

  // Other Egyptian governorate landline: +20 XX XXX XXXX
  const egyptRegionalLandline = /^\+20(\d{2})(\d{3})(\d{4})$/.exec(trimmed);
  if (egyptRegionalLandline) {
    return `+20 ${egyptRegionalLandline[1]} ${egyptRegionalLandline[2]} ${egyptRegionalLandline[3]}`;
  }

  return trimmed;
}
