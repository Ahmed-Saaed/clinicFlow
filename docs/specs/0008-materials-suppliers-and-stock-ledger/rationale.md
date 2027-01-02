# 0008. Materials, suppliers and stock ledger (Rationale)

## Context

Small private clinics in Egypt regularly run out of consumables mid procedure or overbuy because stock is tracked on paper or in overwritten spreadsheets. In ClinicFlow, stock must be an auditable append only movement ledger where every change records an actor and a reason, never a mutable number that staff overwrite silently.

Three forces shape this design:
1. **Correctness and concurrency on PostgreSQL**: Two staff members or tabs recording stock usage at the same time must never produce an inconsistent `onHandQuantity` or bypass the clinic's `allowNegativeStock` setting. At the same time, the product requires a nightly assertion proving zero drift between `Material.onHandQuantity` and the sum of `StockMovement` rows.
2. **Alert signal without fatigue**: Clinic owners and authorized desk staff need timely low stock alerts when stock drops below threshold, a daily reminder for items still below threshold, and a one time escalation if an alert sits unacknowledged for 7 days. Alert storms from repeated usage below threshold or duplicate job runs would make staff ignore the feature.
3. **Existing foundation constraints**: Spec `0002` already created `materials`, `suppliers`, `stock_movements`, and `notifications` tables with composite tenant foreign keys (`ON DELETE RESTRICT`), `CHECK` constraints, and partial unique index `notifications_open_low_stock_key` on `(clinic_id, related_entity_id, recipient_user_id) WHERE type = 'LOW_STOCK' AND status = 'OPEN'`. Spec `0004` already defines the canonical permission catalog (`materials.read`, `materials.write`, `materials.alerts.manage`, `notifications.read`, `notifications.manage`) and clinic stock settings (`allowNegativeStock`, `defaultLowStockThreshold`). Spec `0005` already runs scheduled Cairo jobs on Inngest.

Not deciding the concurrency lock, crossing state machine, and notification deduplication strategy before building risks silent stock drift, duplicate alert spam, or constraint violations against `notifications_open_low_stock_key`.

## Options considered

### Option 1: Row locked atomic movement projection with threshold crossing state machine and scheduled Cairo Inngest jobs

Wrap every stock movement inside a single PostgreSQL transaction that acquires `SELECT ... FOR UPDATE` on the `Material` row, validates the negative stock rule, appends the `StockMovement`, updates `Material.onHandQuantity`, and evaluates threshold crossings and `Notification` state transitions atomically. Run two daily Cairo Inngest crons for the nightly drift check (`03:00` Cairo) and the 7 day escalation plus daily below threshold digest (`08:00` Cairo).

**Pros**:
- Guarantees strong consistency between `StockMovement` rows and `Material.onHandQuantity` under concurrent writes.
- Requires zero new database migrations, zero new environment variables, and zero new infrastructure (basis: Spec `0002`, Spec `0005`).
- Respects `notifications_open_low_stock_key` cleanly by resolving prior daily digests before creating the new Cairo day's digest and scoping 7 day escalations strictly to `relatedEntityType = "material"`.

**Cons**:
- Serializes concurrent writes on the same material row for the duration of the transaction.
- Server assigned `occurredAt = nowUtc()` disallows backdating movements (late entries record the context in `reason`).

### Option 2: Pure read time sum of `StockMovement` rows (no projected `Material.onHandQuantity`)

Ignore `Material.onHandQuantity` and compute stock on hand by summing `StockMovement.quantityDelta` on every list, detail, and alert read.

**Pros**:
- Impossible for a stored projection to drift from the movement ledger.
- Simpler write path when negative stock is allowed.

**Cons**:
- Still requires a row lock on `Material` during `USE_OUT` writes when `allowNegativeStock = false` to prevent concurrent negative stock bypasses.
- Leaves the existing Spec `0002` `Material.onHandQuantity` column stale and contradicts the PRD requirement for a projected on hand value verified nightly for zero drift (basis: `PRD.md` FR-39).
- Adds a `GROUP BY` aggregation to every material catalogue list and low stock filter query.

### Option 3: Database triggers for projection updates and threshold alerts

Use PostgreSQL `AFTER INSERT` triggers on `stock_movements` to update `materials.on_hand_quantity` and insert `notifications`.

**Pros**:
- Enforces projection updates even if a raw SQL script inserts into `stock_movements`.

**Cons**:
- Splits domain rules (recipient permission resolution, localized notification metadata, clinic settings, audit logging) across raw SQL triggers and TypeScript services, violating ClinicFlow's Clean Architecture boundary in `AGENTS.md` (basis: `AGENTS.md`, Clean Architecture boundaries).
- Harder to unit test and evolve as Feature 11 adds price alerts and notification preferences.

## Rationale

Option 1 is the best fit for ClinicFlow's operational and architectural constraints. Because `Material.onHandQuantity` already exists in the Spec `0002` schema and `PRD.md` FR-39 explicitly requires a nightly projection drift check, keeping `onHandQuantity` updated atomically inside a `SELECT ... FOR UPDATE` transaction gives fast indexed reads for the catalogue and low stock filters while preventing concurrent negative stock bypasses (basis: Spec `0002`, `PRD.md` FR-38 and FR-39).

Evaluating threshold crossings (`prevOnHand >= effectiveThreshold && nextOnHand < effectiveThreshold`) inside the same transaction ensures that repeated consumption while already low never spams alerts and that acknowledging a material's alert closes it across all recipients until stock recovers and crosses again. Pairing that with two focused Cairo Inngest functions reuses the proven scheduling pipeline from Spec `0005` and `0007` with zero new operational overhead (basis: Spec `0005`, `AGENTS.md`).

Using `relatedEntityType = "clinic_stock_digest"` for the daily digest and resolving the previous day's open digest before inserting today's row avoids colliding with the existing `notifications_open_low_stock_key` partial unique index while keeping zero schema migrations.

## References

**Project sources**:
- `AGENTS.md`: Clean Architecture boundaries, `getTenantDb(ctx)`, Cairo time, strict TypeScript, and zero PII logging rules
- `PRD.md`: Feature 3 functional requirements (FR-33, FR-34, FR-38 through FR-43) and definition of done
- `QA_ACCEPTANCE.md`: Material catalogue and permission test expectations (QA-29 through QA-33)
- Spec `0002` (`docs/specs/0002-core-data-model/index.md`): `Material`, `Supplier`, `StockMovement`, `Notification`, `CHECK` constraints, and partial unique indexes
- Spec `0004` (`docs/specs/0004-authentication-and-clinic-workspace/index.md`): Canonical permission catalog (`src/server/auth/permissions.ts`) and clinic settings
- Spec `0005` (`docs/specs/0005-whatsapp-reminders-and-webhook-loop/index.md`): Inngest Cairo cron and idempotent job conventions
- Installed skills: `prisma-client-api`, `shadcn`, `next-intl-app-router`, `react-hook-form`, `ask-sonner`, `vercel-react-best-practices`, `vercel-composition-patterns`, `web-design-guidelines`, `vitest`

**Practices & standards**:
- Append only inventory ledger with pessimistic row locking (`SELECT ... FOR UPDATE`) for invariant preservation under concurrency
- Idempotent scheduled jobs using deterministic deduplication keys (`dedupeKey`)
- Archive over hard delete (`archivedAt` + `ON DELETE RESTRICT`) to preserve audit and financial history
