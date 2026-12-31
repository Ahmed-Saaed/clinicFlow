import type { Prisma, PrismaClient } from "@prisma/client";
import { getPrismaClient } from "@/server/db/prisma";
import { TenantContextError } from "@/server/lib/errors";

/**
 * Shared clinic tenant context contract.
 *
 * Every clinic-owned query and service call in ClinicFlow must receive its
 * `clinicId` from verified server-side session membership, never from a
 * client request body, query parameter, or header.
 *
 * Feature 5 (Authentication & clinic workspace) will populate this context
 * from Better Auth sessions and ClinicMembership records.
 */
export type ClinicRole = "OWNER" | "DESK" | "OPERATOR";

export interface TenantContext {
  clinicId: string;
  userId: string;
  role: ClinicRole;
}

// All 18 clinic-owned Prisma model names (PascalCase, matching Prisma extension `model`).
const TENANT_MODELS = new Set<string>([
  "ClinicMembership",
  "AuditLog",
  "Patient",
  "PatientConsent",
  "PhoneTombstone",
  "Doctor",
  "Appointment",
  "Reminder",
  "MessageEvent",
  "Material",
  "Supplier",
  "StockMovement",
  "MaterialPriceObservation",
  "MaterialPriceAlertRule",
  "Notification",
  "Insurer",
  "ApprovalRequest",
  "ApprovalChaseTask",
]);

// Strictly append-only models: updates and deletes are always rejected.
const APPEND_ONLY_MODELS = new Set<string>([
  "AuditLog",
  "PatientConsent",
  "StockMovement",
  "MaterialPriceObservation",
]);

// The only fields that may be updated on MessageEvent (desk attention resolution).
const MESSAGE_EVENT_ALLOWED_UPDATE_FIELDS = new Set<string>([
  "needsAttention",
  "attentionResolvedAt",
  "attentionResolvedByUserId",
]);

const READ_OPERATIONS = new Set<string>([
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);

const UNIQUE_READ_OPERATIONS = new Set<string>(["findUnique", "findUniqueOrThrow"]);

const CREATE_OPERATIONS = new Set<string>([
  "create",
  "createMany",
  "createManyAndReturn",
]);

const UPDATE_MANY_OPERATIONS = new Set<string>(["updateMany", "updateManyAndReturn"]);

const MUTATION_OPERATIONS = new Set<string>([
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
  "upsert",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

/**
 * Recursively inspects a Prisma `where` object for any explicit `clinicId`
 * condition that conflicts with the verified `TenantContext.clinicId`.
 */
function assertNoConflictingClinicId(where: unknown, clinicId: string): void {
  if (Array.isArray(where)) {
    for (const item of where) {
      assertNoConflictingClinicId(item, clinicId);
    }
    return;
  }

  if (!isPlainRecord(where)) {
    return;
  }

  for (const [key, value] of Object.entries(where)) {
    if (key === "clinicId") {
      if (typeof value === "string") {
        if (value !== clinicId) {
          throw new TenantContextError(
            "Query attempted to access a different clinicId."
          );
        }
        continue;
      }

      if (isPlainRecord(value)) {
        if (typeof value.equals === "string" && value.equals !== clinicId) {
          throw new TenantContextError(
            "Query filter attempted to match a different clinicId."
          );
        }
        if (Array.isArray(value.in)) {
          for (const candidate of value.in) {
            if (candidate !== clinicId) {
              throw new TenantContextError(
                "Query `in` filter attempted to include a different clinicId."
              );
            }
          }
        }
        if (value.not === clinicId) {
          throw new TenantContextError(
            "Query `not` filter attempted to exclude the active clinicId."
          );
        }
        if (Array.isArray(value.notIn) && value.notIn.includes(clinicId)) {
          throw new TenantContextError(
            "Query `notIn` filter attempted to exclude the active clinicId."
          );
        }
      }
      continue;
    }

    if (isPlainRecord(value) || Array.isArray(value)) {
      assertNoConflictingClinicId(value, clinicId);
    }
  }
}

/**
 * Wraps a general `where` clause in `{ AND: [where, { clinicId }] }` so
 * top-level `OR` filters can never bypass tenant isolation.
 */
function wrapWhereWithAnd(where: unknown, clinicId: string): Record<string, unknown> {
  assertNoConflictingClinicId(where, clinicId);
  if (isPlainRecord(where) && Object.keys(where).length > 0) {
    return { AND: [where, { clinicId }] };
  }
  return { clinicId };
}

/**
 * Scopes a Prisma `WhereUniqueInput` by preserving top-level unique keys
 * while appending `{ clinicId }` into `AND`.
 */
function wrapUniqueWhere(where: unknown, clinicId: string): Record<string, unknown> {
  assertNoConflictingClinicId(where, clinicId);
  if (!isPlainRecord(where)) {
    throw new TenantContextError("Unique query requires a valid `where` filter.");
  }

  const existingAnd = Array.isArray(where.AND)
    ? where.AND
    : isPlainRecord(where.AND)
      ? [where.AND]
      : [];

  return {
    ...where,
    AND: [...existingAnd, { clinicId }],
  };
}

/**
 * Validates and injects `clinicId` into a single create payload.
 */
function injectClinicIdOnRecord(
  record: unknown,
  clinicId: string
): Record<string, unknown> {
  if (!isPlainRecord(record)) {
    throw new TenantContextError("Create operation requires a data object.");
  }

  if ("clinicId" in record && record.clinicId !== undefined) {
    if (record.clinicId !== clinicId) {
      throw new TenantContextError("Create payload specified a conflicting clinicId.");
    }
  }

  // Guard against relation-connect tampering (`clinic: { connect: { id: other } }`).
  if ("clinic" in record && isPlainRecord(record.clinic)) {
    const connect = record.clinic.connect;
    if (isPlainRecord(connect) && "id" in connect && connect.id !== clinicId) {
      throw new TenantContextError(
        "Create payload attempted to connect a different clinic."
      );
    }
  }

  // If the caller connected via `clinic: { connect: { id } }`, avoid adding
  // duplicate `clinicId` scalar which Prisma rejects on checked create inputs.
  if ("clinic" in record && record.clinic !== undefined) {
    return record;
  }

  return {
    ...record,
    clinicId,
  };
}

/**
 * Injects `clinicId` on single objects or arrays for create operations.
 */
function injectClinicIdOnCreateData(data: unknown, clinicId: string): unknown {
  if (Array.isArray(data)) {
    return data.map((item) => injectClinicIdOnRecord(item, clinicId));
  }
  return injectClinicIdOnRecord(data, clinicId);
}

/**
 * Validates update payloads: forbids mutating `clinicId` or `clinic`, and
 * restricts `MessageEvent` updates exclusively to desk attention fields.
 */
function validateUpdateData(model: string, data: unknown): void {
  if (!isPlainRecord(data)) {
    throw new TenantContextError("Update operation requires a data object.");
  }

  if ("clinicId" in data || "clinic" in data) {
    throw new TenantContextError(
      "Mutating clinicId on an existing record is forbidden."
    );
  }

  if (model === "MessageEvent") {
    const keys = Object.keys(data);
    if (keys.length === 0) {
      throw new TenantContextError(
        "MessageEvent update must specify at least one attention resolution field."
      );
    }
    for (const key of keys) {
      if (!MESSAGE_EVENT_ALLOWED_UPDATE_FIELDS.has(key)) {
        throw new TenantContextError(
          `MessageEvent is append-only; updating field "${key}" is forbidden.`
        );
      }
    }
  }
}

/**
 * Builds the underlying Prisma `$extends` client that enforces clinic scoping
 * and append-only guards on every model operation.
 */
function createExtendedTenantClient(baseClient: PrismaClient, clinicId: string) {
  return baseClient.$extends({
    name: "clinicflow-tenant-isolation",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_MODELS.has(model)) {
            throw new TenantContextError(
              `Model "${model}" is not accessible through getTenantDb().`
            );
          }

          // Enforce append-only rules on immutable tables.
          if (APPEND_ONLY_MODELS.has(model) && MUTATION_OPERATIONS.has(operation)) {
            throw new TenantContextError(
              `Model "${model}" is append-only; "${operation}" is forbidden.`
            );
          }

          // Enforce MessageEvent delete/upsert restrictions.
          if (
            model === "MessageEvent" &&
            (operation === "delete" ||
              operation === "deleteMany" ||
              operation === "upsert")
          ) {
            throw new TenantContextError(
              `Model "MessageEvent" is append-only; "${operation}" is forbidden.`
            );
          }

          const nextArgs: Record<string, unknown> = isPlainRecord(args)
            ? { ...args }
            : {};

          if (READ_OPERATIONS.has(operation)) {
            nextArgs.where = wrapWhereWithAnd(nextArgs.where, clinicId);
            return query(nextArgs);
          }

          if (UNIQUE_READ_OPERATIONS.has(operation)) {
            nextArgs.where = wrapUniqueWhere(nextArgs.where, clinicId);
            return query(nextArgs);
          }

          if (CREATE_OPERATIONS.has(operation)) {
            nextArgs.data = injectClinicIdOnCreateData(nextArgs.data, clinicId);
            return query(nextArgs);
          }

          if (operation === "update") {
            validateUpdateData(model, nextArgs.data);
            nextArgs.where = wrapUniqueWhere(nextArgs.where, clinicId);
            return query(nextArgs);
          }

          if (UPDATE_MANY_OPERATIONS.has(operation)) {
            validateUpdateData(model, nextArgs.data);
            nextArgs.where = wrapWhereWithAnd(nextArgs.where, clinicId);
            return query(nextArgs);
          }

          if (operation === "delete") {
            nextArgs.where = wrapUniqueWhere(nextArgs.where, clinicId);
            return query(nextArgs);
          }

          if (operation === "deleteMany") {
            nextArgs.where = wrapWhereWithAnd(nextArgs.where, clinicId);
            return query(nextArgs);
          }

          if (operation === "upsert") {
            nextArgs.where = wrapUniqueWhere(nextArgs.where, clinicId);
            nextArgs.create = injectClinicIdOnCreateData(nextArgs.create, clinicId);
            validateUpdateData(model, nextArgs.update);
            return query(nextArgs);
          }

          throw new TenantContextError(
            `Unsupported operation "${operation}" on tenant-scoped client.`
          );
        },
      },
    },
  });
}

type ExtendedTenantClient = ReturnType<typeof createExtendedTenantClient>;

/**
 * The 18 clinic-owned model delegates exposed on both `TenantDb` and `TenantTx`.
 * Global models (`clinic`, `user`) and raw SQL methods (`$queryRaw`, `$executeRaw`,
 * `$queryRawUnsafe`, `$executeRawUnsafe`) are intentionally omitted.
 */
export type TenantModels = Pick<
  ExtendedTenantClient,
  | "clinicMembership"
  | "auditLog"
  | "patient"
  | "patientConsent"
  | "phoneTombstone"
  | "doctor"
  | "appointment"
  | "reminder"
  | "messageEvent"
  | "material"
  | "supplier"
  | "stockMovement"
  | "materialPriceObservation"
  | "materialPriceAlertRule"
  | "notification"
  | "insurer"
  | "approvalRequest"
  | "approvalChaseTask"
>;

export type TenantTx = TenantModels;

export interface TenantDb extends TenantModels {
  $transaction: <T>(
    fn: (tx: TenantTx) => Promise<T>,
    options?: {
      maxWait?: number;
      timeout?: number;
      isolationLevel?: Prisma.TransactionIsolationLevel;
    }
  ) => Promise<T>;
}

/**
 * Picks only the 18 tenant model delegates onto a clean object so global models
 * and raw SQL escape hatches are absent at both compile time and runtime.
 */
function pickTenantModels(client: TenantModels): TenantModels {
  return {
    clinicMembership: client.clinicMembership,
    auditLog: client.auditLog,
    patient: client.patient,
    patientConsent: client.patientConsent,
    phoneTombstone: client.phoneTombstone,
    doctor: client.doctor,
    appointment: client.appointment,
    reminder: client.reminder,
    messageEvent: client.messageEvent,
    material: client.material,
    supplier: client.supplier,
    stockMovement: client.stockMovement,
    materialPriceObservation: client.materialPriceObservation,
    materialPriceAlertRule: client.materialPriceAlertRule,
    notification: client.notification,
    insurer: client.insurer,
    approvalRequest: client.approvalRequest,
    approvalChaseTask: client.approvalChaseTask,
  };
}

/**
 * Returns a strict tenant-scoped Prisma client bound to `ctx.clinicId`.
 *
 * Enforces `clinicId` on every read via `AND` wrapping, injects `clinicId` on
 * writes, rejects tampered or mutated `clinicId` with `TenantContextError`,
 * blocks updates/deletes on append-only tables, and omits global models and
 * raw SQL escape hatches.
 */
export function getTenantDb(
  ctx: TenantContext,
  baseClient: PrismaClient = getPrismaClient()
): TenantDb {
  const clinicId = ctx.clinicId.trim();
  if (clinicId.length === 0) {
    throw new TenantContextError(
      "TenantContext.clinicId must be a non-empty string.",
      500
    );
  }

  const extended = createExtendedTenantClient(baseClient, clinicId);
  const models = pickTenantModels(extended);

  return {
    ...models,
    $transaction: async <T>(
      fn: (tx: TenantTx) => Promise<T>,
      options?: {
        maxWait?: number;
        timeout?: number;
        isolationLevel?: Prisma.TransactionIsolationLevel;
      }
    ): Promise<T> => {
      return extended.$transaction(async (tx) => {
        return fn(pickTenantModels(tx as unknown as TenantModels));
      }, options);
    },
  };
}
