/**
 * Shared typed server error hierarchy for ClinicFlow.
 *
 * Every domain and infrastructure error carries a machine-readable `code`
 * and an HTTP `status` so Route Handlers can map failures cleanly into the
 * standard `{ error: { code, message, requestId } }` envelope without leaking
 * stack traces or raw patient PII.
 */
export class AppError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(options: {
    code: string;
    message: string;
    status: number;
    cause?: unknown;
  }) {
    super(options.message, options.cause ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code;
    this.status = options.status;
  }
}

/**
 * Thrown when a database operation violates tenant isolation boundaries,
 * supplies an empty or conflicting `clinicId`, attempts to mutate `clinicId`,
 * or attempts an illegal mutation on an append-only table.
 */
export class TenantContextError extends AppError {
  constructor(message: string, status: 403 | 500 = 403) {
    super({
      code: "TENANT_CONTEXT_ERROR",
      message,
      status,
    });
  }
}

/**
 * Thrown when user or system input fails domain validation (for example,
 * an invalid E.164 phone number or an invalid calendar date).
 */
export class ValidationError extends AppError {
  constructor(message: string, code = "VALIDATION_ERROR") {
    super({
      code,
      message,
      status: 422,
    });
  }
}

/**
 * Thrown when a required server environment variable is missing or malformed.
 */
export class EnvError extends AppError {
  constructor(message: string) {
    super({
      code: "ENV_ERROR",
      message,
      status: 500,
    });
  }
}

/**
 * Thrown when a request lacks a valid authenticated session or belongs to
 * a disabled user account.
 */
export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required.") {
    super({
      code: "UNAUTHORIZED",
      message,
      status: 401,
    });
  }
}

/**
 * Thrown when an authenticated user lacks the required clinic membership,
 * role, or permission to perform the requested action.
 */
export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.") {
    super({
      code: "FORBIDDEN",
      message,
      status: 403,
    });
  }
}

/**
 * Thrown when a requested clinic-scoped resource does not exist (or belongs
 * to a different clinic and must not be disclosed).
 */
export class NotFoundError extends AppError {
  constructor(message = "Requested resource was not found.") {
    super({
      code: "NOT_FOUND",
      message,
      status: 404,
    });
  }
}

/**
 * Thrown when a mutation violates a business invariant or uniqueness rule
 * (for example, deactivating the last active clinic Owner or self-deactivating).
 */
export class ConflictError extends AppError {
  constructor(message: string, code = "CONFLICT") {
    super({
      code,
      message,
      status: 409,
    });
  }
}

/**
 * Thrown when a visitor inside the fictional demo sandbox attempts a restricted
 * mutation (such as changing demo passwords, deactivating canonical demo staff,
 * or renaming the demo clinic).
 */
export class DemoActionRestrictedError extends AppError {
  constructor(
    message = "This action is restricted inside the interactive demo sandbox."
  ) {
    super({
      code: "DEMO_ACTION_RESTRICTED",
      message,
      status: 403,
    });
  }
}

/**
 * Thrown when a caller exceeds a rate limit or cooldown window (for example,
 * manual WhatsApp reminder resend capped at once per appointment per hour).
 */
export class RateLimitError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(message: string, retryAfterSeconds: number) {
    super({
      code: "RATE_LIMITED",
      message,
      status: 429,
    });
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}
