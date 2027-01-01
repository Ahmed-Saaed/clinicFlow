import crypto from "node:crypto";
import type {
  SendTemplateMessageInput,
  SendTemplateMessageResult,
  WhatsAppProvider,
} from "./types";

export type MockSendOutcome =
  { type: "success"; providerMessageId?: string } | { type: "error"; error: Error };

/**
 * Deterministic offline WhatsApp provider adapter for local development and
 * automated Vitest suites.
 *
 * By default, every send succeeds immediately with a synthetic `wamid.mock.<uuid>`
 * ID and records the call in memory. Tests can enqueue scripted failures or
 * custom provider message IDs via `enqueueOutcome()`.
 */
export class MockWhatsAppProvider implements WhatsAppProvider {
  public readonly name = "mock" as const;

  private readonly queuedOutcomes: MockSendOutcome[] = [];
  private readonly sentCalls: Array<{
    input: SendTemplateMessageInput;
    providerMessageId: string;
  }> = [];

  /**
   * Queues a one-shot scripted outcome (success or error) to be consumed by
   * the next `sendTemplateMessage` call.
   */
  enqueueOutcome(outcome: MockSendOutcome): void {
    this.queuedOutcomes.push(outcome);
  }

  /**
   * Returns a shallow copy of all successful mock sends recorded since reset.
   */
  getSentCalls(): ReadonlyArray<{
    input: SendTemplateMessageInput;
    providerMessageId: string;
  }> {
    return [...this.sentCalls];
  }

  /**
   * Clears recorded calls and any queued test outcomes.
   */
  reset(): void {
    this.queuedOutcomes.length = 0;
    this.sentCalls.length = 0;
  }

  async sendTemplateMessage(
    input: SendTemplateMessageInput
  ): Promise<SendTemplateMessageResult> {
    const nextOutcome = this.queuedOutcomes.shift();
    if (nextOutcome?.type === "error") {
      throw nextOutcome.error;
    }

    const providerMessageId =
      nextOutcome?.type === "success" && nextOutcome.providerMessageId
        ? nextOutcome.providerMessageId
        : `wamid.mock.${crypto.randomUUID()}`;

    this.sentCalls.push({ input, providerMessageId });
    return { providerMessageId };
  }
}
