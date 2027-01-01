import { NextResponse } from "next/server";
import { getWhatsAppWebhookEnv } from "@/server/lib/env";
import { EnvError } from "@/server/lib/errors";
import {
  getOrCreateRequestId,
  jsonErrorResponse,
  jsonResponse,
} from "@/server/lib/http";
import { createRequestLogger } from "@/server/lib/logger";
import {
  MAX_WHATSAPP_WEBHOOK_BYTES,
  processMetaWebhookPayload,
  verifyMetaWebhookSignature,
  verifyWebhookToken,
  type MetaWebhookPayload,
} from "@/server/services/whatsapp-webhook.service";

export const dynamic = "force-dynamic";

/**
 * `GET /api/webhooks/whatsapp`
 * Meta WhatsApp Cloud API webhook verification handshake.
 *
 * Verifies `hub.verify_token` using SHA-256 + `crypto.timingSafeEqual` against
 * `WHATSAPP_WEBHOOK_VERIFY_TOKEN` and returns plain-text `hub.challenge` (200).
 * Fails closed with 500 if webhook env vars are unconfigured.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = getOrCreateRequestId(request);
  const reqLogger = createRequestLogger(requestId);

  let env;
  try {
    env = getWhatsAppWebhookEnv();
  } catch (error) {
    if (error instanceof EnvError) {
      reqLogger.error({ err: error }, "WhatsApp webhook environment not configured");
      return jsonErrorResponse({
        code: error.code,
        message: "Webhook configuration is incomplete.",
        status: 500,
        requestId,
      });
    }
    throw error;
  }

  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const verifyToken = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");

  if (mode !== "subscribe" || !verifyToken || !challenge) {
    return jsonErrorResponse({
      code: "VALIDATION_ERROR",
      message: "Missing or invalid webhook verification query parameters.",
      status: 400,
      requestId,
    });
  }

  if (!verifyWebhookToken(verifyToken, env.verifyToken)) {
    reqLogger.warn({ mode }, "Rejected WhatsApp webhook verification token");
    return jsonErrorResponse({
      code: "FORBIDDEN",
      message: "Webhook verification token mismatch.",
      status: 403,
      requestId,
    });
  }

  return new NextResponse(challenge, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "x-request-id": requestId,
    },
  });
}

/**
 * `POST /api/webhooks/whatsapp`
 * Receives Meta WhatsApp Cloud API delivery receipts and patient replies.
 *
 * Enforces a 1 MB raw body cap, reads raw bytes via `request.arrayBuffer()`,
 * verifies `X-Hub-Signature-256` HMAC-SHA256 before parsing JSON, and processes
 * each event in its own deduplicated PostgreSQL transaction.
 */
export async function POST(request: Request): Promise<Response> {
  const requestId = getOrCreateRequestId(request);
  const reqLogger = createRequestLogger(requestId);

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_WHATSAPP_WEBHOOK_BYTES
    ) {
      return jsonErrorResponse({
        code: "PAYLOAD_TOO_LARGE",
        message: "Webhook payload exceeds the 1 MB limit.",
        status: 413,
        requestId,
      });
    }
  }

  let env;
  try {
    env = getWhatsAppWebhookEnv();
  } catch (error) {
    if (error instanceof EnvError) {
      reqLogger.error({ err: error }, "WhatsApp webhook environment not configured");
      return jsonErrorResponse({
        code: error.code,
        message: "Webhook configuration is incomplete.",
        status: 500,
        requestId,
      });
    }
    throw error;
  }

  const rawBuffer = Buffer.from(await request.arrayBuffer());
  if (rawBuffer.byteLength > MAX_WHATSAPP_WEBHOOK_BYTES) {
    return jsonErrorResponse({
      code: "PAYLOAD_TOO_LARGE",
      message: "Webhook payload exceeds the 1 MB limit.",
      status: 413,
      requestId,
    });
  }

  const signatureHeader = request.headers.get("x-hub-signature-256");
  const validSignature = verifyMetaWebhookSignature(
    rawBuffer,
    signatureHeader,
    env.appSecret
  );

  if (!validSignature) {
    reqLogger.warn(
      { hasSignature: Boolean(signatureHeader), byteLength: rawBuffer.byteLength },
      "Rejected WhatsApp webhook with missing or invalid signature"
    );
    return jsonErrorResponse({
      code: "UNAUTHORIZED",
      message: "Invalid webhook signature.",
      status: 401,
      requestId,
    });
  }

  let payload: MetaWebhookPayload;
  try {
    payload = JSON.parse(rawBuffer.toString("utf8")) as MetaWebhookPayload;
  } catch {
    return jsonErrorResponse({
      code: "VALIDATION_ERROR",
      message: "Webhook body must be valid JSON.",
      status: 400,
      requestId,
    });
  }

  try {
    const summary = await processMetaWebhookPayload(payload, requestId);
    reqLogger.info(summary, "Processed WhatsApp webhook payload");
    return jsonResponse({ received: true }, { status: 200, requestId });
  } catch (error) {
    reqLogger.error(
      { err: error },
      "Database or processing error while handling WhatsApp webhook"
    );
    return jsonErrorResponse({
      code: "INTERNAL_SERVER_ERROR",
      message: "Failed to process webhook event.",
      status: 500,
      requestId,
    });
  }
}
