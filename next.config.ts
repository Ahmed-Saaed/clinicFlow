import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

/**
 * Next.js configuration for ClinicFlow.
 *
 * - Wires next-intl to `src/i18n/request.ts` for Arabic RTL and English LTR routing.
 * - Keeps Pino in serverExternalPackages so Node logger internals stay out of
 *   serverless bundles.
 */
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  serverExternalPackages: ["pino"],
};

export default withNextIntl(nextConfig);
