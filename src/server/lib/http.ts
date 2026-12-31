import { NextResponse } from "next/server";

/**
 * Standard API error payload shared across all ClinicFlow Route Handlers.
 */
export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    requestId: string;
  };
}

// Allow simple safe request ID characters if a proxy or client supplies one.
const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Reads an incoming x-request-id header if it looks safe, or generates a fresh
 * UUID so every API response and log line carries a traceable request ID.
 */
export function getOrCreateRequestId(request?: Request): string {
  const incoming = request?.headers.get("x-request-id")?.trim();
  if (incoming && SAFE_REQUEST_ID_PATTERN.test(incoming)) {
    return incoming;
  }

  return crypto.randomUUID();
}

/**
 * Builds a JSON NextResponse with the x-request-id header always attached.
 */
export function jsonResponse<T>(
  body: T,
  options: {
    status?: number;
    requestId: string;
    headers?: HeadersInit;
  }
): NextResponse<T> {
  const headers = new Headers(options.headers);
  headers.set("x-request-id", options.requestId);

  return NextResponse.json(body, {
    status: options.status ?? 200,
    headers,
  });
}

/**
 * Builds a standardized error JSON response (`{ error: { code, message, requestId } }`)
 * with the x-request-id header attached. Never pass raw database errors or
 * stack traces into `message`.
 */
export function jsonErrorResponse(options: {
  code: string;
  message: string;
  status: number;
  requestId: string;
  headers?: HeadersInit;
}): NextResponse<ApiErrorEnvelope> {
  return jsonResponse(
    {
      error: {
        code: options.code,
        message: options.message,
        requestId: options.requestId,
      },
    },
    {
      status: options.status,
      requestId: options.requestId,
      headers: options.headers,
    }
  );
}
