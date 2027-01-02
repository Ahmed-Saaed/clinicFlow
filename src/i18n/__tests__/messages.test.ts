import { describe, expect, it } from "vitest";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import { formatMissingTranslationKey } from "@/i18n/request";

/**
 * Recursively collects all leaf key paths from a nested translation object.
 */
function collectKeyPaths(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      keys.push(...collectKeyPaths(value as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe("i18n dictionaries and missing key formatting", () => {
  it("keeps identical key hierarchies between messages/ar.json and messages/en.json", () => {
    const arKeys = collectKeyPaths(arMessages);
    const enKeys = collectKeyPaths(enMessages);

    expect(arKeys).toEqual(enKeys);
    expect(Object.keys(arMessages).sort()).toEqual([
      "appointments",
      "approvals",
      "auth",
      "common",
      "demo",
      "designSystem",
      "desk",
      "landing",
      "legal",
      "materials",
      "measurement",
      "nav",
      "notifications",
      "public",
      "settings",
      "states",
      "validation",
      "workspace",
    ]);
  });

  it("formats missing translation keys loudly with and without a namespace", () => {
    expect(formatMissingTranslationKey("common", "unknownKey")).toBe(
      "[MISSING: common.unknownKey]"
    );
    expect(formatMissingTranslationKey(undefined, "orphanKey")).toBe(
      "[MISSING: orphanKey]"
    );
  });
});
