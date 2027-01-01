import type { Locale } from "@prisma/client";
import { formatCairoTime } from "@/lib/format/time";

/**
 * Canonical versioned reminder template metadata locked in code.
 *
 * Clinics cannot edit template wording freely because Meta WhatsApp Cloud API
 * requires pre-approved templates with exact parameter positions and button IDs.
 */
export const APPOINTMENT_REMINDER_TEMPLATE_NAME = "appointment_reminder_v1";
export const APPOINTMENT_REMINDER_TEMPLATE_VERSION = "1";

/**
 * Canonical quick-reply button payloads shared between outbound template
 * previews and inbound Meta webhook reply matching.
 */
export const WHATSAPP_BUTTON_CONFIRM_ID = "CONFIRM_APPOINTMENT";
export const WHATSAPP_BUTTON_CANCEL_ID = "CANCEL_APPOINTMENT";

export interface TemplateButton {
  id: typeof WHATSAPP_BUTTON_CONFIRM_ID | typeof WHATSAPP_BUTTON_CANCEL_ID;
  label: string;
}

export interface RenderedReminderTemplate {
  templateName: typeof APPOINTMENT_REMINDER_TEMPLATE_NAME;
  templateVersion: typeof APPOINTMENT_REMINDER_TEMPLATE_VERSION;
  language: Locale;
  metaLanguageCode: "ar" | "en";
  bodyParameters: readonly [string, string, string, string];
  bodyText: string;
  buttons: readonly [TemplateButton, TemplateButton];
}

export interface RenderReminderTemplateInput {
  language: Locale;
  patientName: string;
  clinicName: string;
  doctorDisplayName: string | null | undefined;
  startsAt: Date;
}

const FALLBACK_DOCTOR_LABEL: Readonly<Record<Locale, string>> = {
  AR: "العيادة",
  EN: "the clinic",
};

const TEMPLATE_BUTTONS: Readonly<
  Record<Locale, readonly [TemplateButton, TemplateButton]>
> = {
  AR: [
    { id: WHATSAPP_BUTTON_CONFIRM_ID, label: "تأكيد الموعد" },
    { id: WHATSAPP_BUTTON_CANCEL_ID, label: "إلغاء الموعد" },
  ],
  EN: [
    { id: WHATSAPP_BUTTON_CONFIRM_ID, label: "Confirm" },
    { id: WHATSAPP_BUTTON_CANCEL_ID, label: "Cancel" },
  ],
};

/**
 * Renders the versioned `appointment_reminder_v1` template with its 4 positional
 * parameters, exact localized wording, and quick-reply button definitions.
 *
 * Positional parameter order:
 *   1. Patient full name
 *   2. Clinic name
 *   3. Doctor display name (or localized fallback "العيادة" / "the clinic")
 *   4. Cairo 12-hour date and time
 */
export function renderAppointmentReminderTemplate(
  input: RenderReminderTemplateInput
): RenderedReminderTemplate {
  const appLocale = input.language === "AR" ? "ar" : "en";
  const doctorLabel =
    input.doctorDisplayName && input.doctorDisplayName.trim().length > 0
      ? input.doctorDisplayName.trim()
      : FALLBACK_DOCTOR_LABEL[input.language];

  const cairoDateTime = formatCairoTime(input.startsAt, appLocale, "dateTime");

  const bodyParameters: readonly [string, string, string, string] = [
    input.patientName.trim(),
    input.clinicName.trim(),
    doctorLabel,
    cairoDateTime,
  ];

  const [p1, p2, p3, p4] = bodyParameters;
  const bodyText =
    input.language === "AR"
      ? `مرحبًا ${p1}، نذكرك بموعدك في ${p2} مع ${p3} يوم ${p4}. يرجى التأكيد أو الإلغاء باستخدام الأزرار أدناه.`
      : `Hello ${p1}, this is a reminder for your appointment at ${p2} with ${p3} on ${p4}. Please confirm or cancel using the buttons below.`;

  return {
    templateName: APPOINTMENT_REMINDER_TEMPLATE_NAME,
    templateVersion: APPOINTMENT_REMINDER_TEMPLATE_VERSION,
    language: input.language,
    metaLanguageCode: appLocale,
    bodyParameters,
    bodyText,
    buttons: TEMPLATE_BUTTONS[input.language],
  };
}

// Arabic diacritics (tashkeel), superscript alef, and tatweel.
const ARABIC_DIACRITICS_PATTERN = /[\u064B-\u065F\u0670\u0640]/g;

// Alef with hamza above/below or madda normalized to bare alef.
const ARABIC_ALEF_VARIANTS_PATTERN = /[أإآ]/g;

// Unicode punctuation and symbols stripped around standalone STOP keywords.
const PUNCTUATION_AND_SYMBOLS_PATTERN = /[\p{P}\p{S}]/gu;

/**
 * Normalized whole-message STOP keywords in English and Arabic.
 * Note: Arabic keywords are stored after alef normalization ("إلغاء" -> "الغاء",
 * "إيقاف" -> "ايقاف") so both hamza and non-hamza spellings match identically.
 */
const NORMALIZED_STOP_KEYWORDS = new Set<string>([
  "STOP",
  "UNSUBSCRIBE",
  "الغاء",
  "توقف",
  "ايقاف",
]);

/**
 * Normalizes an inbound WhatsApp message text before checking for a standalone
 * STOP opt-out keyword:
 *   1. Strips Arabic diacritics and tatweel
 *   2. Normalizes alef/hamza variants (أ / إ / آ -> ا)
 *   3. Removes punctuation and symbols
 *   4. Collapses and trims whitespace
 *   5. Uppercases ASCII letters
 */
export function normalizeStopCandidate(rawText: string): string {
  return rawText
    .replace(ARABIC_DIACRITICS_PATTERN, "")
    .replace(ARABIC_ALEF_VARIANTS_PATTERN, "ا")
    .replace(PUNCTUATION_AND_SYMBOLS_PATTERN, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/**
 * Returns true if and only if the entire inbound message is a recognized
 * Arabic or English STOP opt-out keyword.
 *
 * Full sentences (such as "أريد إلغاء موعدي" / "I want to cancel my appointment")
 * return false so they are routed to the front desk as free text instead of
 * opting the patient out of all future reminders.
 */
export function isStopKeyword(rawText: string): boolean {
  const normalized = normalizeStopCandidate(rawText);
  return normalized.length > 0 && NORMALIZED_STOP_KEYWORDS.has(normalized);
}
