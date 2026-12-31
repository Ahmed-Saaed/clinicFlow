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
  constructor(message: string) {
    super({
      code: "VALIDATION_ERROR",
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
