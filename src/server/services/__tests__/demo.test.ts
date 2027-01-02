import { afterEach, describe, expect, it } from "vitest";
import { DEMO_IDS } from "../../../../prisma/seed";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import {
  getDefaultMockWhatsAppProvider,
  getWhatsAppProvider,
} from "@/server/integrations/whatsapp";
import {
  getDemoSandboxEnv,
  getPublicContactEmail,
  getPublicSiteUrl,
  resetServerEnvCache,
} from "@/server/lib/env";
import { DemoActionRestrictedError } from "@/server/lib/errors";
import { buildPublicMetadata } from "@/server/lib/seo";
import {
  extractClientIp,
  hashClientIpForRateLimit,
  isCanonicalDemoUser,
  resolveDemoPostSwitchPath,
} from "@/server/services/demo.service";

describe("Spec 0007 unit tests: public env, SEO routes, role redirect, and mock WhatsApp guard", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetServerEnvCache();
  });

  it("resolves public site URL and contact email with safe defaults", () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.BETTER_AUTH_URL;
    delete process.env.NEXT_PUBLIC_CONTACT_EMAIL;
    resetServerEnvCache();

    expect(getPublicSiteUrl()).toBe("http://localhost:3000");
    expect(getPublicContactEmail()).toBe("hello@clinicflow.example");

    process.env.NEXT_PUBLIC_APP_URL = "https://clinicflow.app/";
    process.env.NEXT_PUBLIC_CONTACT_EMAIL = "ops@clinicflow.app";
    resetServerEnvCache();

    expect(getPublicSiteUrl()).toBe("https://clinicflow.app");
    expect(getPublicContactEmail()).toBe("ops@clinicflow.app");
  });

  it("defaults DEMO_SANDBOX_ENABLED to true in dev/test and false in production", () => {
    delete process.env.DEMO_SANDBOX_ENABLED;
    delete process.env.DEMO_USER_PASSWORD;
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    resetServerEnvCache();

    expect(getDemoSandboxEnv().enabled).toBe(true);

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    resetServerEnvCache();
    expect(getDemoSandboxEnv().enabled).toBe(false);

    process.env.DEMO_SANDBOX_ENABLED = "true";
    resetServerEnvCache();
    expect(() => getDemoSandboxEnv()).toThrow(/DEMO_USER_PASSWORD/);

    process.env.DEMO_USER_PASSWORD = "ProdDemoSecret!2027";
    resetServerEnvCache();
    expect(getDemoSandboxEnv()).toEqual({
      enabled: true,
      password: "ProdDemoSecret!2027",
    });
  });

  it("redirects DESK safely off /settings to /desk while preserving other workspace paths", () => {
    expect(resolveDemoPostSwitchPath("DESK", "/settings")).toBe("/desk");
    expect(resolveDemoPostSwitchPath("DESK", "/ar/settings")).toBe("/desk");
    expect(resolveDemoPostSwitchPath("DESK", "/en/appointments")).toBe("/appointments");
    expect(resolveDemoPostSwitchPath("OWNER", "/settings")).toBe("/settings");
    expect(resolveDemoPostSwitchPath("OWNER", "/unknown-path")).toBe("/desk");
  });

  it("forces MockWhatsAppProvider when isDemo is true even if WHATSAPP_PROVIDER_MODE=meta", () => {
    process.env.WHATSAPP_PROVIDER_MODE = "meta";
    process.env.WHATSAPP_ACCESS_TOKEN = "meta-live-token-for-unit-test";
    resetServerEnvCache();

    const demoProvider = getWhatsAppProvider({ isDemo: true });
    expect(demoProvider).toBe(getDefaultMockWhatsAppProvider());
  });

  it("generates public-only sitemap.xml and workspace-disallowing robots.txt", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://clinicflow.app";
    resetServerEnvCache();

    const entries = sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls).toEqual([
      "https://clinicflow.app/ar",
      "https://clinicflow.app/en",
      "https://clinicflow.app/ar/privacy",
      "https://clinicflow.app/en/privacy",
      "https://clinicflow.app/ar/terms",
      "https://clinicflow.app/en/terms",
    ]);

    const robotsConfig = robots();
    expect(robotsConfig.sitemap).toBe("https://clinicflow.app/sitemap.xml");
    const firstRule = Array.isArray(robotsConfig.rules)
      ? robotsConfig.rules[0]
      : robotsConfig.rules;
    expect(firstRule?.disallow).toContain("/api/");
    expect(firstRule?.disallow).toContain("/sign-in");
    expect(firstRule?.disallow).toContain("/desk");
    expect(firstRule?.disallow).toContain("/settings");
  });

  it("builds localized canonical, hreflang, Open Graph, and Twitter metadata for AR and EN public routes (AC-2)", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://clinicflow.app";
    resetServerEnvCache();

    const arMeta = buildPublicMetadata({
      locale: "ar",
      pathname: "/privacy",
      title: "سياسة الخصوصية",
      description: "وصف الخصوصية",
    });
    expect(arMeta.alternates?.canonical).toBe("https://clinicflow.app/ar/privacy");
    expect(arMeta.alternates?.languages).toEqual({
      ar: "https://clinicflow.app/ar/privacy",
      en: "https://clinicflow.app/en/privacy",
      "x-default": "https://clinicflow.app/ar/privacy",
    });
    expect((arMeta.openGraph as { locale?: string })?.locale).toBe("ar_EG");
    expect((arMeta.twitter as { card?: string })?.card).toBe("summary_large_image");

    const enMeta = buildPublicMetadata({
      locale: "en",
      pathname: "",
      title: "ClinicFlow",
      description: "Clinic ops",
    });
    expect(enMeta.alternates?.canonical).toBe("https://clinicflow.app/en");
    expect((enMeta.openGraph as { locale?: string })?.locale).toBe("en_US");
  });

  it("identifies canonical demo users, hashes client IPs without leaking raw IP, and constructs 403 DemoActionRestrictedError (AC-4, AC-7)", () => {
    process.env.BETTER_AUTH_SECRET = "0123456789abcdef0123456789abcdef";
    process.env.BETTER_AUTH_URL = "http://localhost:3000";
    resetServerEnvCache();

    expect(isCanonicalDemoUser(DEMO_IDS.ownerUser)).toBe(true);
    expect(isCanonicalDemoUser(DEMO_IDS.deskUser)).toBe(true);
    expect(isCanonicalDemoUser("11111111-1111-4111-8111-111111111111")).toBe(false);

    const req = new Request("http://localhost:3000/api/demo/enter", {
      headers: { "x-forwarded-for": "198.51.100.42, 10.0.0.1" },
    });
    const rawIp = extractClientIp(req);
    expect(rawIp).toBe("198.51.100.42");

    const hashed = hashClientIpForRateLimit(rawIp);
    expect(hashed).toHaveLength(32);
    expect(hashed).not.toContain("198.51.100.42");
    expect(hashClientIpForRateLimit(rawIp)).toBe(hashed);

    const err = new DemoActionRestrictedError();
    expect(err.status).toBe(403);
    expect(err.code).toBe("DEMO_ACTION_RESTRICTED");
  });
});
