import type { NextConfig } from "next";

/**
 * Next.js configuration for ClinicFlow.
 *
 * Keeping Pino in serverExternalPackages prevents Next.js from bundling
 * Node-only logger internals into serverless chunks.
 */
const nextConfig: NextConfig = {
  serverExternalPackages: ["pino"],
};

export default nextConfig;
