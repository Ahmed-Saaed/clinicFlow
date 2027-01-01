import { getWhatsAppProviderEnv } from "@/server/lib/env";
import { MetaWhatsAppProvider } from "./meta-provider";
import { MockWhatsAppProvider } from "./mock-provider";
import type { WhatsAppProvider } from "./types";

export { MetaWhatsAppProvider } from "./meta-provider";
export { MockWhatsAppProvider, type MockSendOutcome } from "./mock-provider";
export {
  PermanentProviderError,
  TransientProviderError,
  WhatsAppProviderError,
  type SendTemplateMessageInput,
  type SendTemplateMessageResult,
  type WhatsAppProvider,
} from "./types";

const defaultMockProvider = new MockWhatsAppProvider();
const defaultMetaProvider = new MetaWhatsAppProvider();
let testProviderOverride: WhatsAppProvider | null = null;

/**
 * Returns the active WhatsApp provider adapter based on `WHATSAPP_PROVIDER_MODE`
 * (or the active test override if set).
 */
export function getWhatsAppProvider(): WhatsAppProvider {
  if (testProviderOverride) {
    return testProviderOverride;
  }

  const env = getWhatsAppProviderEnv();
  return env.mode === "meta" ? defaultMetaProvider : defaultMockProvider;
}

/**
 * Returns the singleton `MockWhatsAppProvider` instance so tests can inspect
 * recorded sends or enqueue transient/permanent failure sequences.
 */
export function getDefaultMockWhatsAppProvider(): MockWhatsAppProvider {
  return defaultMockProvider;
}

/**
 * Replaces the active provider for automated tests (pass `null` to restore
 * normal environment-based selection).
 */
export function setWhatsAppProviderOverride(provider: WhatsAppProvider | null): void {
  testProviderOverride = provider;
}
