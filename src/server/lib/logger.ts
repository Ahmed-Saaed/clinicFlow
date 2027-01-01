import pino, { type Logger } from "pino";
import { getLogLevel, getNodeEnv } from "./env";

/**
 * Fields that must never appear in logs (patient data, secrets, supplier quotes).
 * Pino replaces matching values with "[Redacted]" before writing JSON output.
 */
const REDACT_PATHS = [
  "phone",
  "phoneE164",
  "patientName",
  "email",
  "authorization",
  "cookie",
  "password",
  "token",
  "secret",
  "supplierQuote",
  "from",
  "to",
  "wa_id",
  "replyText",
  '["x-hub-signature-256"]',
  "accessToken",
  "verifyToken",
  "appSecret",
  "*.phone",
  "*.phoneE164",
  "*.patientName",
  "*.email",
  "*.authorization",
  "*.cookie",
  "*.password",
  "*.token",
  "*.secret",
  "*.supplierQuote",
  "*.from",
  "*.to",
  "*.wa_id",
  "*.replyText",
  "*.accessToken",
  "*.verifyToken",
  "*.appSecret",
  "*.*.phone",
  "*.*.phoneE164",
  "*.*.patientName",
  "*.*.email",
  "*.*.supplierQuote",
  "*.*.from",
  "*.*.to",
  "*.*.wa_id",
  "*.*.replyText",
  "*.*.accessToken",
  "*.*.verifyToken",
  "*.*.appSecret",
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-hub-signature-256"]',
];

/**
 * Safe error serializer for Pino.
 *
 * Strips Prisma `meta` fields, raw webhook payloads, request headers, and
 * arbitrary nested objects so accidental PII or credentials inside thrown
 * errors never reach log storage.
 */
function serializeSafeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) {
    return {
      type: typeof err,
      message: "Non-Error value thrown",
    };
  }

  const errorWithCode = err as Error & { code?: unknown };
  const safeError: Record<string, unknown> = {
    type: err.constructor?.name ?? "Error",
    name: err.name,
    message: err.message,
  };

  if (
    typeof errorWithCode.code === "string" ||
    typeof errorWithCode.code === "number"
  ) {
    safeError.code = errorWithCode.code;
  }

  // Only include stack traces in local development, never in production logs.
  if (getNodeEnv() === "development" && err.stack) {
    safeError.stack = err.stack;
  }

  return safeError;
}

/**
 * Application-wide structured JSON logger.
 *
 * Uses plain JSON output without pino-pretty worker threads so it stays
 * fast and safe inside Vercel serverless functions.
 */
export const logger: Logger = pino({
  level: getLogLevel(),
  base: {
    service: "clinicflow",
    env: getNodeEnv(),
  },
  redact: {
    paths: REDACT_PATHS,
    censor: "[Redacted]",
  },
  serializers: {
    err: serializeSafeError,
    error: serializeSafeError,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

/**
 * Creates a child logger bound to a single HTTP request ID so every log line
 * from that request can be traced together.
 */
export function createRequestLogger(requestId: string): Logger {
  return logger.child({ requestId });
}
