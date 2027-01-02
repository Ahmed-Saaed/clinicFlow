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
 * Valid WhatsApp provider adapter modes.
 * - "mock": offline deterministic adapter for local development and tests.
 * - "meta": live Meta WhatsApp Cloud API over native fetch.
 */
const whatsAppProviderModeSchema = z.enum(["mock", "meta"]);

const whatsAppApiVersionSchema = z
  .string()
  .regex(
    /^v\d+\.\d+$/,
    "WHATSAPP_API_VERSION must match v<major>.<minor> (e.g. v21.0)."
  );

export type WhatsAppProviderMode = z.infer<typeof whatsAppProviderModeSchema>;

export interface WhatsAppProviderEnv {
  mode: WhatsAppProviderMode;
  apiVersion: string;
  accessToken: string | null;
}

export interface WhatsAppWebhookEnv {
  appSecret: string;
  verifyToken: string;
}

export interface InngestEnv {
  eventKey: string | null;
  signingKey: string | null;
}

export interface DemoSandboxEnv {
  enabled: boolean;
  password: string;
}

const DEFAULT_PUBLIC_SITE_URL = "http://localhost:3000";
const DEFAULT_PUBLIC_CONTACT_EMAIL = "hello@clinicflow.example";
const DEFAULT_DEMO_SANDBOX_PASSWORD = "ClinicFlowDemo!2026";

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
let cachedWhatsAppProviderEnv: WhatsAppProviderEnv | null = null;
let cachedWhatsAppWebhookEnv: WhatsAppWebhookEnv | null = null;
let cachedInngestEnv: InngestEnv | null = null;
let cachedPublicSiteUrl: string | null = null;
let cachedPublicContactEmail: string | null = null;
let cachedDemoSandboxEnv: DemoSandboxEnv | null = null;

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
 * Lazily reads and validates outbound WhatsApp provider configuration.
 *
 * Defaults to `mock` mode in development and test so local runs never need
 * live Meta credentials. When `WHATSAPP_PROVIDER_MODE=meta`, requires a
 * non-empty `WHATSAPP_ACCESS_TOKEN`.
 */
export function getWhatsAppProviderEnv(): WhatsAppProviderEnv {
  if (cachedWhatsAppProviderEnv) {
    return cachedWhatsAppProviderEnv;
  }

  const rawMode = process.env.WHATSAPP_PROVIDER_MODE ?? "mock";
  const parsedMode = whatsAppProviderModeSchema.safeParse(rawMode);
  if (!parsedMode.success) {
    throw new EnvError('Invalid WHATSAPP_PROVIDER_MODE (must be "mock" or "meta").');
  }

  const rawApiVersion = process.env.WHATSAPP_API_VERSION ?? "v21.0";
  const parsedApiVersion = whatsAppApiVersionSchema.safeParse(rawApiVersion);
  if (!parsedApiVersion.success) {
    throw new EnvError(
      "Invalid WHATSAPP_API_VERSION (must match v<major>.<minor>, e.g. v21.0)."
    );
  }

  const rawAccessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() ?? "";
  if (parsedMode.data === "meta" && rawAccessToken.length === 0) {
    throw new EnvError(
      "WHATSAPP_ACCESS_TOKEN is required when WHATSAPP_PROVIDER_MODE is set to meta."
    );
  }

  cachedWhatsAppProviderEnv = {
    mode: parsedMode.data,
    apiVersion: parsedApiVersion.data,
    accessToken: rawAccessToken.length > 0 ? rawAccessToken : null,
  };

  return cachedWhatsAppProviderEnv;
}

/**
 * Lazily reads and validates Meta WhatsApp webhook secrets.
 *
 * Validated separately from provider credentials so webhook endpoints fail
 * closed with `EnvError` (500) if `WHATSAPP_APP_SECRET` or
 * `WHATSAPP_WEBHOOK_VERIFY_TOKEN` is missing.
 */
export function getWhatsAppWebhookEnv(): WhatsAppWebhookEnv {
  if (cachedWhatsAppWebhookEnv) {
    return cachedWhatsAppWebhookEnv;
  }

  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() ?? "";
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ?? "";

  const missing: string[] = [];
  if (appSecret.length === 0) {
    missing.push("WHATSAPP_APP_SECRET");
  }
  if (verifyToken.length === 0) {
    missing.push("WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  }

  if (missing.length > 0) {
    throw new EnvError(
      `Invalid or missing WhatsApp webhook environment variables: ${missing.join(", ")}`
    );
  }

  cachedWhatsAppWebhookEnv = {
    appSecret,
    verifyToken,
  };

  return cachedWhatsAppWebhookEnv;
}

/**
 * Lazily reads and validates Inngest event and signing keys.
 *
 * Optional in development and test (where the local Inngest Dev Server runs
 * unsigned); required in production so scheduled jobs and webhooks stay signed.
 */
export function getInngestEnv(): InngestEnv {
  if (cachedInngestEnv) {
    return cachedInngestEnv;
  }

  const eventKey = process.env.INNGEST_EVENT_KEY?.trim() || null;
  const signingKey = process.env.INNGEST_SIGNING_KEY?.trim() || null;

  if (getNodeEnv() === "production") {
    const missing: string[] = [];
    if (!eventKey) {
      missing.push("INNGEST_EVENT_KEY");
    }
    if (!signingKey) {
      missing.push("INNGEST_SIGNING_KEY");
    }
    if (missing.length > 0) {
      throw new EnvError(
        `Invalid or missing Inngest production environment variables: ${missing.join(", ")}`
      );
    }
  }

  cachedInngestEnv = {
    eventKey,
    signingKey,
  };

  return cachedInngestEnv;
}

/**
 * Resolves the canonical public site origin for SEO metadata, Open Graph
 * images, `sitemap.xml`, `robots.txt`, and same-origin checks.
 *
 * Resolution order: `NEXT_PUBLIC_APP_URL` -> `BETTER_AUTH_URL` -> `http://localhost:3000`.
 * Trailing slashes are stripped so callers can concatenate paths predictably.
 */
export function getPublicSiteUrl(): string {
  if (cachedPublicSiteUrl) {
    return cachedPublicSiteUrl;
  }

  const rawCandidate =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.BETTER_AUTH_URL?.trim() ||
    DEFAULT_PUBLIC_SITE_URL;

  const parsed = z.string().url().safeParse(rawCandidate);
  if (!parsed.success) {
    throw new EnvError(
      "NEXT_PUBLIC_APP_URL (or BETTER_AUTH_URL) must be a valid absolute URL."
    );
  }

  cachedPublicSiteUrl = parsed.data.replace(/\/+$/, "");
  return cachedPublicSiteUrl;
}

/**
 * Resolves the public concierge onboarding and privacy contact email displayed
 * on the landing, privacy, and terms pages.
 */
export function getPublicContactEmail(): string {
  if (cachedPublicContactEmail) {
    return cachedPublicContactEmail;
  }

  const rawEmail = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim();
  if (!rawEmail) {
    cachedPublicContactEmail = DEFAULT_PUBLIC_CONTACT_EMAIL;
    return cachedPublicContactEmail;
  }

  const parsed = z.string().email().safeParse(rawEmail);
  if (!parsed.success) {
    throw new EnvError("NEXT_PUBLIC_CONTACT_EMAIL must be a valid email address.");
  }

  cachedPublicContactEmail = parsed.data;
  return cachedPublicContactEmail;
}

/**
 * Lazily reads and validates interactive demo sandbox configuration.
 *
 * - `DEMO_SANDBOX_ENABLED` defaults to `true` in `development`/`test` and `false`
 *   in `production` unless explicitly set to `"true"`.
 * - `DEMO_USER_PASSWORD` is required in `production` whenever the sandbox is
 *   enabled, and falls back to the local demo password in `development`/`test`.
 */
export function getDemoSandboxEnv(): DemoSandboxEnv {
  if (cachedDemoSandboxEnv) {
    return cachedDemoSandboxEnv;
  }

  const nodeEnv = getNodeEnv();
  const rawEnabled = process.env.DEMO_SANDBOX_ENABLED?.trim().toLowerCase();

  let enabled: boolean;
  if (rawEnabled === undefined || rawEnabled === "") {
    enabled = nodeEnv !== "production";
  } else if (rawEnabled === "true") {
    enabled = true;
  } else if (rawEnabled === "false") {
    enabled = false;
  } else {
    throw new EnvError('DEMO_SANDBOX_ENABLED must be "true" or "false".');
  }

  const rawPassword = process.env.DEMO_USER_PASSWORD?.trim() ?? "";
  if (enabled && nodeEnv === "production" && rawPassword.length === 0) {
    throw new EnvError(
      "DEMO_USER_PASSWORD is required in production when DEMO_SANDBOX_ENABLED is true."
    );
  }

  cachedDemoSandboxEnv = {
    enabled,
    password: rawPassword.length > 0 ? rawPassword : DEFAULT_DEMO_SANDBOX_PASSWORD,
  };

  return cachedDemoSandboxEnv;
}

/**
 * Clears the cached environment object. Useful in automated tests that
 * swap process.env values between test cases.
 */
export function resetServerEnvCache(): void {
  cachedEnv = null;
  cachedTombstoneSecret = null;
  cachedAuthEnv = null;
  cachedWhatsAppProviderEnv = null;
  cachedWhatsAppWebhookEnv = null;
  cachedInngestEnv = null;
  cachedPublicSiteUrl = null;
  cachedPublicContactEmail = null;
  cachedDemoSandboxEnv = null;
}
