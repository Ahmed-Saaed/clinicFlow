import type { MetadataRoute } from "next";
import { getPublicSiteUrl } from "@/server/lib/env";

const PUBLIC_PATHS = ["", "/privacy", "/terms"] as const;

/**
 * Generates `/sitemap.xml` covering only public bilingual routes (`/ar`, `/en`,
 * `/privacy`, `/terms`) with `xhtml:link` language alternates.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getPublicSiteUrl();
  const lastModified = new Date();
  const entries: MetadataRoute.Sitemap = [];

  for (const path of PUBLIC_PATHS) {
    const arUrl = `${siteUrl}/ar${path}`;
    const enUrl = `${siteUrl}/en${path}`;
    const priority = path === "" ? 1.0 : 0.6;
    const changeFrequency = path === "" ? "weekly" : "monthly";

    entries.push(
      {
        url: arUrl,
        lastModified,
        changeFrequency,
        priority,
        alternates: {
          languages: {
            ar: arUrl,
            en: enUrl,
            "x-default": arUrl,
          },
        },
      },
      {
        url: enUrl,
        lastModified,
        changeFrequency,
        priority,
        alternates: {
          languages: {
            ar: arUrl,
            en: enUrl,
            "x-default": arUrl,
          },
        },
      }
    );
  }

  return entries;
}
