import type { Locale } from "@prisma/client";

/**
 * Canonical input passed to a `WhatsAppProvider` adapter to dispatch a single
 * pre-approved template message.
 */
export interface SendTemplateMessageInput {
  reminderId: string;
  phoneNumberId: string;
  toPhoneE164: string;
  templateName: string;
  language: Locale;
  bodyParameters: readonly [string, string, string, string];
}

/**
 * Canonical provider response returned when WhatsApp accepts an outbound message.
 */
export interface SendTemplateMessageResult {
  providerMessageId: string;
}

/**
 * Base error thrown by WhatsApp provider adapters carrying a canonical
 * `failureCode` suitable for persisting on `Reminder.failureCode` and
 * surfacing in staff notifications without raw PII.
 */
export abstract class WhatsAppProviderError extends Error {
  public readonly failureCode: string;
  public readonly retryable: boolean;

  constructor(options: {
    failureCode: string;
    message: string;
    retryable: boolean;
    cause?: unknown;
  }) {
    super(options.message, options.cause ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.failureCode = options.failureCode;
    this.retryable = options.retryable;
  }
}

/**
 * Retryable provider failure (`429`, `5xx`, `TIMEOUT`, `NETWORK_ERROR`).
 * Inngest retries these automatically up to the function's retry budget.
 */
export class TransientProviderError extends WhatsAppProviderError {
  constructor(failureCode: string, message: string, cause?: unknown) {
    super({ failureCode, message, retryable: true, cause });
  }
}

/**
 * Permanent provider failure (`4xx` except `429`, `INVALID_RESPONSE`).
 * Inngest marks these `NonRetriableError` immediately without further retries.
 */
export class PermanentProviderError extends WhatsAppProviderError {
  constructor(failureCode: string, message: string, cause?: unknown) {
    super({ failureCode, message, retryable: false, cause });
  }
}

/**
 * Provider boundary for sending approved WhatsApp template messages.
 * Implemented by `MetaWhatsAppProvider` (live Cloud API) and
 * `MockWhatsAppProvider` (offline local development and automated tests).
 */
export interface WhatsAppProvider {
  readonly name: "meta" | "mock";
  sendTemplateMessage(
    input: SendTemplateMessageInput
  ): Promise<SendTemplateMessageResult>;
}
