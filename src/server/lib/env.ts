import { z } from "zod";
import { EnvError } from "@/server/lib/errors";

/**
 * Valid log levels supported by Pino.
 */
const logLevelSchema = z.enum([
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
]);

/**
 * Valid Node runtime environments.
 */
const nodeEnvSchema = z.enum(["development", "test", "production"]);

const tombstoneHmacSecretSchema = z
  .string()
  .regex(
    /^[0-9a-fA-F]{64,}$/,
    "TOMBSTONE_HMAC_SECRET must be at least 64 hex characters (32 random bytes)."
  );

/**
 * Better Auth environment schema, validated lazily via `getAuthEnv()` so
 * `next build` and health checks succeed without live auth secrets while
 * auth endpoints fail loudly at runtime if misconfigured.
 */
const authEnvSchema = z.object({
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters."),
  BETTER_AUTH_URL: z
    .string()
    .url("BETTER_AUTH_URL must be a valid absolute URL (e.g. http://localhost:3000)."),
  BETTER_AUTH_TRUSTED_ORIGINS: z.string().optional(),
});

export interface AuthEnv {
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
}

/**
 * Full server environment schema for the scaffold phase.
 *
 * Future features will extend this schema with their own variables
 * (such as WhatsApp credentials or Inngest keys).
 */
const serverEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required to connect to PostgreSQL."),
  DIRECT_URL: z.string().min(1).optional(),
  TOMBSTONE_HMAC_SECRET: tombstoneHmacSecretSchema.optional(),
  LOG_LEVEL: logLevelSchema.default("info"),
  NODE_ENV: nodeEnvSchema.default("development"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
export type LogLevel = z.infer<typeof logLevelSchema>;
export type NodeEnv = z.infer<typeof nodeEnvSchema>;

// Cached validated environment so we only parse process.env once per process.
let cachedEnv: ServerEnv | null = null;
let cachedTombstoneSecret: string | null = null;
let cachedAuthEnv: AuthEnv | null = null;

/**
 * Lazily reads and validates server environment variables on first use.
 *
 * Why lazy? Next.js imports server modules during `next build` in CI where
 * live production database secrets may not exist. Validating lazily lets
 * builds succeed while still failing loudly at runtime if a secret is missing.
 */
export function getServerEnv(): ServerEnv {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const missingFields = parsed.error.issues
      .map((issue) => issue.path.join(".") || "environment")
      .join(", ");

    throw new Error(
      `Invalid or missing server environment variables: ${missingFields}`
    );
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

/**
 * Reads the configured log level without requiring DATABASE_URL to be set.
 * This lets the logger boot safely even before database configuration is ready.
 */
export function getLogLevel(): LogLevel {
  const parsed = logLevelSchema.safeParse(process.env.LOG_LEVEL);
  return parsed.success ? parsed.data : "info";
}

/**
 * Reads NODE_ENV safely with a default of "development".
 */
export function getNodeEnv(): NodeEnv {
  const parsed = nodeEnvSchema.safeParse(process.env.NODE_ENV);
  return parsed.success ? parsed.data : "development";
}

/**
 * Lazily reads and validates TOMBSTONE_HMAC_SECRET (minimum 64 hex chars / 32 bytes).
 *
 * Validated separately from DATABASE_URL so health checks and builds do not fail
 * when only database config is present, while tombstone hashing always fails loudly
 * with EnvError if the secret is missing or too short.
 */
export function getTombstoneHmacSecret(): string {
  if (cachedTombstoneSecret) {
    return cachedTombstoneSecret;
  }

  const parsed = tombstoneHmacSecretSchema.safeParse(process.env.TOMBSTONE_HMAC_SECRET);
  if (!parsed.success) {
    throw new EnvError(
      "Invalid or missing TOMBSTONE_HMAC_SECRET (must be at least 64 hex characters / 32 bytes)."
    );
  }

  cachedTombstoneSecret = parsed.data;
  return cachedTombstoneSecret;
}

/**
 * Lazily reads and validates Better Auth configuration (`BETTER_AUTH_SECRET`,
 * `BETTER_AUTH_URL`, and optional comma-separated `BETTER_AUTH_TRUSTED_ORIGINS`).
 *
 * Always includes `BETTER_AUTH_URL` in `trustedOrigins` alongside any extra
 * comma-separated origins so CSRF and origin validation stay strict.
 */
export function getAuthEnv(): AuthEnv {
  if (cachedAuthEnv) {
    return cachedAuthEnv;
  }

  const parsed = authEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const missingFields = parsed.error.issues
      .map((issue) => issue.path.join(".") || "auth environment")
      .join(", ");

    throw new EnvError(
      `Invalid or missing Better Auth environment variables: ${missingFields}`
    );
  }

  const extraOrigins = (parsed.data.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  const trustedOrigins = Array.from(
    new Set([parsed.data.BETTER_AUTH_URL, ...extraOrigins])
  );

  cachedAuthEnv = {
    secret: parsed.data.BETTER_AUTH_SECRET,
    baseURL: parsed.data.BETTER_AUTH_URL,
    trustedOrigins,
  };

  return cachedAuthEnv;
}

/**
 * Clears the cached environment object. Useful in automated tests that
 * swap process.env values between test cases.
 */
export function resetServerEnvCache(): void {
  cachedEnv = null;
  cachedTombstoneSecret = null;
  cachedAuthEnv = null;
}
