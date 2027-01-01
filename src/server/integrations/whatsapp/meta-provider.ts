import { getWhatsAppProviderEnv } from "@/server/lib/env";
import {
  PermanentProviderError,
  TransientProviderError,
  type SendTemplateMessageInput,
  type SendTemplateMessageResult,
  type WhatsAppProvider,
} from "./types";

const META_REQUEST_TIMEOUT_MS = 10_000;

interface MetaErrorResponse {
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

interface MetaSuccessResponse {
  messages?: Array<{
    id?: unknown;
  }>;
}

/**
 * Thin typed Meta WhatsApp Cloud API adapter using native Node 22 `fetch`.
 *
 * Enforces a strict 10 second timeout, strips the leading `+` from E.164 phone
 * numbers as required by Meta's `/messages` endpoint, and maps responses into
 * `TransientProviderError` (retryable) or `PermanentProviderError` (terminal)
 * with canonical `failureCode` values.
 */
export class MetaWhatsAppProvider implements WhatsAppProvider {
  public readonly name = "meta" as const;

  async sendTemplateMessage(
    input: SendTemplateMessageInput
  ): Promise<SendTemplateMessageResult> {
    const env = getWhatsAppProviderEnv();
    if (!env.accessToken) {
      throw new PermanentProviderError(
        "CONFIG_MISSING",
        "WHATSAPP_ACCESS_TOKEN is not configured for Meta provider mode."
      );
    }

    const url = `https://graph.facebook.com/${env.apiVersion}/${encodeURIComponent(
      input.phoneNumberId
    )}/messages`;

    // Meta Cloud API expects digits without a leading "+" sign.
    const toDigits = input.toPhoneE164.replace(/^\+/, "");
    const languageCode = input.language === "AR" ? "ar" : "en";

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: toDigits,
      type: "template",
      template: {
        name: input.templateName,
        language: {
          code: languageCode,
        },
        components: [
          {
            type: "body",
            parameters: input.bodyParameters.map((text) => ({
              type: "text",
              text,
            })),
          },
        ],
      },
    };

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        throw new TransientProviderError(
          "TIMEOUT",
          "Meta WhatsApp Cloud API request timed out after 10 seconds.",
          error
        );
      }

      throw new TransientProviderError(
        "NETWORK_ERROR",
        "Network error while calling Meta WhatsApp Cloud API.",
        error
      );
    }

    if (!response.ok) {
      let metaErrorCode: number | null = null;
      try {
        const errorBody = (await response.json()) as MetaErrorResponse;
        if (typeof errorBody?.error?.code === "number") {
          metaErrorCode = errorBody.error.code;
        }
      } catch {
        // Ignore malformed error JSON and fall back to HTTP status code.
      }

      const failureCode =
        metaErrorCode !== null ? `META_${metaErrorCode}` : `HTTP_${response.status}`;

      if (response.status === 429 || response.status >= 500) {
        throw new TransientProviderError(
          failureCode,
          `Meta WhatsApp Cloud API returned transient HTTP ${response.status}.`
        );
      }

      throw new PermanentProviderError(
        failureCode,
        `Meta WhatsApp Cloud API rejected the request with HTTP ${response.status}.`
      );
    }

    let body: MetaSuccessResponse;
    try {
      body = (await response.json()) as MetaSuccessResponse;
    } catch (error) {
      throw new PermanentProviderError(
        "INVALID_RESPONSE",
        "Meta WhatsApp Cloud API returned non-JSON response body.",
        error
      );
    }

    const messageId = body.messages?.[0]?.id;
    if (typeof messageId !== "string" || messageId.trim().length === 0) {
      throw new PermanentProviderError(
        "INVALID_RESPONSE",
        "Meta WhatsApp Cloud API response did not contain messages[0].id."
      );
    }

    return {
      providerMessageId: messageId.trim(),
    };
  }
}
