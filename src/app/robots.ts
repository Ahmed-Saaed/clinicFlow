import type { MetadataRoute } from "next";
import { getPublicSiteUrl } from "@/server/lib/env";

/**
 * Generates `/robots.txt` allowing crawlers on public bilingual pages while
 * disallowing `/api/`, sign-in, design-system, and all authenticated workspace routes.
 */
export default function robots(): MetadataRoute.Robots {
  const siteUrl = getPublicSiteUrl();

  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/ar",
          "/en",
          "/ar/privacy",
          "/en/privacy",
          "/ar/terms",
          "/en/terms",
        ],
        disallow: [
          "/api/",
          "/sign-in",
          "/ar/sign-in",
          "/en/sign-in",
          "/design-system",
          "/ar/design-system",
          "/en/design-system",
          "/desk",
          "/ar/desk",
          "/en/desk",
          "/appointments",
          "/ar/appointments",
          "/en/appointments",
          "/measurement",
          "/ar/measurement",
          "/en/measurement",
          "/settings",
          "/ar/settings",
          "/en/settings",
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
