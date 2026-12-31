import { z } from "zod";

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

/**
 * Full server environment schema for the scaffold phase.
 *
 * Future features will extend this schema with their own variables
 * (such as Better Auth secrets, WhatsApp credentials, or Inngest keys).
 */
const serverEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required to connect to PostgreSQL."),
  DIRECT_URL: z.string().min(1).optional(),
  LOG_LEVEL: logLevelSchema.default("info"),
  NODE_ENV: nodeEnvSchema.default("development"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
export type LogLevel = z.infer<typeof logLevelSchema>;
export type NodeEnv = z.infer<typeof nodeEnvSchema>;

// Cached validated environment so we only parse process.env once per process.
let cachedEnv: ServerEnv | null = null;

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
 * Clears the cached environment object. Useful in automated tests that
 * swap process.env values between test cases.
 */
export function resetServerEnvCache(): void {
  cachedEnv = null;
}
