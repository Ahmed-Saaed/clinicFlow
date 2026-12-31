import { PrismaClient } from "@prisma/client";
import { getNodeEnv, getServerEnv } from "@/server/lib/env";

// Store the Prisma client on globalThis in development so Next.js hot reloads
// do not open a new connection pool on every file save.
const globalForPrisma = globalThis as typeof globalThis & {
  __clinicFlowPrisma?: PrismaClient;
};

/**
 * Returns the shared PrismaClient singleton.
 *
 * Initialization is lazy: we validate DATABASE_URL via getServerEnv() only
 * when code first talks to the database, so `next build` works without live
 * production database credentials.
 */
export function getPrismaClient(): PrismaClient {
  if (globalForPrisma.__clinicFlowPrisma) {
    return globalForPrisma.__clinicFlowPrisma;
  }

  // Ensure DATABASE_URL is present before constructing PrismaClient.
  const env = getServerEnv();

  const client = new PrismaClient({
    datasourceUrl: env.DATABASE_URL,
    log: getNodeEnv() === "development" ? ["warn", "error"] : ["error"],
  });

  if (getNodeEnv() !== "production") {
    globalForPrisma.__clinicFlowPrisma = client;
  }

  return client;
}

/**
 * Returns the unscoped system PrismaClient.
 *
 * Restricted to server-internal workflows that run before or outside a clinic
 * session: authentication lookup, inbound webhook routing by
 * `whatsappPhoneNumberId` or `providerMessageId`, health checks, and seed scripts.
 * Never call `getSystemDb()` directly from clinic-scoped route handlers or services.
 */
export function getSystemDb(): PrismaClient {
  return getPrismaClient();
}

/**
 * Runs a lightweight `SELECT 1` database check with a strict timeout.
 *
 * The default 5 second timeout gives Neon serverless Postgres time to wake
 * from scale-to-zero without hanging the health endpoint indefinitely.
 */
export async function checkDatabaseHealth(timeoutMs = 5000): Promise<void> {
  const prisma = getPrismaClient();

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`Database health check timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeoutPromise]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}
