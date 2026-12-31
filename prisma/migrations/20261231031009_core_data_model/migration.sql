-- CreateEnum
CREATE TYPE "Locale" AS ENUM ('AR', 'EN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "ClinicRole" AS ENUM ('OWNER', 'DESK', 'OPERATOR');

-- CreateEnum
CREATE TYPE "ActorSource" AS ENUM ('MANUAL', 'JOB', 'WEBHOOK');

-- CreateEnum
CREATE TYPE "ConsentPurpose" AS ENUM ('APPOINTMENT_ADMIN', 'MARKETING_RECALL');

-- CreateEnum
CREATE TYPE "ConsentSource" AS ENUM ('CSV_IMPORT', 'DESK_MANUAL', 'WHATSAPP_OPT_IN', 'WHATSAPP_STOP');

-- CreateEnum
CREATE TYPE "TombstoneReason" AS ENUM ('PATIENT_DELETED', 'PERMANENT_OPT_OUT');

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('BOOKED', 'CONFIRMED', 'CANCELLED', 'NO_SHOW', 'SEEN');

-- CreateEnum
CREATE TYPE "AppointmentSource" AS ENUM ('MANUAL', 'IMPORT');

-- CreateEnum
CREATE TYPE "ReminderStatus" AS ENUM ('SCHEDULED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'CANCELLED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "MessageDirection" AS ENUM ('OUTBOUND', 'INBOUND');

-- CreateEnum
CREATE TYPE "MessageEventType" AS ENUM ('SENT', 'DELIVERED', 'READ', 'FAILED', 'BUTTON_CONFIRM', 'BUTTON_CANCEL', 'TEXT_REPLY', 'STOP_KEYWORD');

-- CreateEnum
CREATE TYPE "MaterialUnit" AS ENUM ('PIECE', 'BOX', 'ML', 'G');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('PURCHASE_IN', 'USE_OUT', 'COUNT_CORRECTION', 'WASTE');

-- CreateEnum
CREATE TYPE "PriceSourceType" AS ENUM ('INVOICE', 'QUOTE', 'RECEIPT', 'OTHER');

-- CreateEnum
CREATE TYPE "PriceAlertDirection" AS ENUM ('INCREASE', 'DECREASE', 'BOTH');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('LOW_STOCK', 'LOW_STOCK_ESCALATION', 'PRICE_CHANGE', 'REMINDER_FAILURE', 'APPROVAL_OVERDUE');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('REQUESTED', 'CHASING', 'APPROVED', 'REJECTED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "ChaseTaskStatus" AS ENUM ('OPEN', 'COMPLETED');

-- CreateTable
CREATE TABLE "clinics" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "default_currency" VARCHAR(3) NOT NULL DEFAULT 'EGP',
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Cairo',
    "default_locale" "Locale" NOT NULL DEFAULT 'AR',
    "reminder_send_hour" INTEGER NOT NULL DEFAULT 18,
    "allow_negative_stock" BOOLEAN NOT NULL DEFAULT false,
    "default_low_stock_threshold" INTEGER NOT NULL DEFAULT 5,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "whatsapp_phone_number_id" TEXT,
    "whatsapp_business_account_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clinics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "display_name" TEXT NOT NULL,
    "image" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_memberships" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" "ClinicRole" NOT NULL,
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "notification_preferences" JSONB NOT NULL DEFAULT '{}',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "clinic_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "actor_source" "ActorSource" NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patients" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone_e164" TEXT,
    "preferred_locale" "Locale" NOT NULL DEFAULT 'AR',
    "operational_notes" TEXT,
    "messaging_opted_out" BOOLEAN NOT NULL DEFAULT false,
    "messaging_opted_out_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "anonymized_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_consents" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "patient_id" TEXT NOT NULL,
    "purpose" "ConsentPurpose" NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "source" "ConsentSource" NOT NULL,
    "recorded_by_user_id" TEXT,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "phone_tombstones" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "reason" "TombstoneReason" NOT NULL,
    "tombstoned_by_user_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_tombstones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctors" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "branch_name" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "doctors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointments" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "patient_id" TEXT NOT NULL,
    "doctor_id" TEXT,
    "branch_name" TEXT,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "status" "AppointmentStatus" NOT NULL DEFAULT 'BOOKED',
    "source" "AppointmentSource" NOT NULL DEFAULT 'MANUAL',
    "operational_notes" TEXT,
    "status_changed_at" TIMESTAMPTZ(3),
    "status_changed_by_user_id" TEXT,
    "status_change_source" "ActorSource",
    "last_manual_resend_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminders" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "appointment_id" TEXT NOT NULL,
    "patient_id" TEXT NOT NULL,
    "template_name" TEXT NOT NULL,
    "template_version" TEXT NOT NULL,
    "language" "Locale" NOT NULL,
    "scheduled_for" TIMESTAMPTZ(3) NOT NULL,
    "send_date" DATE NOT NULL,
    "sent_at" TIMESTAMPTZ(3),
    "provider_message_id" TEXT,
    "status" "ReminderStatus" NOT NULL DEFAULT 'SCHEDULED',
    "is_manual_resend" BOOLEAN NOT NULL DEFAULT false,
    "failure_code" TEXT,
    "skip_reason" TEXT,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reminders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_events" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "reminder_id" TEXT,
    "appointment_id" TEXT,
    "patient_id" TEXT,
    "direction" "MessageDirection" NOT NULL,
    "provider_message_id" TEXT,
    "provider_event_id" TEXT NOT NULL,
    "event_type" "MessageEventType" NOT NULL,
    "reply_text" TEXT,
    "needs_attention" BOOLEAN NOT NULL DEFAULT false,
    "attention_resolved_at" TIMESTAMPTZ(3),
    "attention_resolved_by_user_id" TEXT,
    "payload_redacted" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "materials" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "unit" "MaterialUnit" NOT NULL,
    "low_stock_threshold" INTEGER,
    "on_hand_quantity" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppliers" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone_e164" TEXT,
    "notes" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "material_id" TEXT NOT NULL,
    "movement_type" "StockMovementType" NOT NULL,
    "quantity_delta" INTEGER NOT NULL,
    "resulting_on_hand" INTEGER NOT NULL,
    "negative_stock_flag" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "actor_user_id" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_price_observations" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "material_id" TEXT NOT NULL,
    "supplier_id" TEXT NOT NULL,
    "unit_price_minor" INTEGER NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'EGP',
    "quantity_priced" DECIMAL(10,3) NOT NULL DEFAULT 1,
    "unit_priced" TEXT NOT NULL,
    "observed_at" DATE NOT NULL,
    "source_type" "PriceSourceType" NOT NULL,
    "source_reference" TEXT NOT NULL,
    "notes" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "material_price_observations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_price_alert_rules" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "material_id" TEXT,
    "direction" "PriceAlertDirection" NOT NULL DEFAULT 'INCREASE',
    "threshold_percent" DECIMAL(5,2) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "material_price_alert_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "recipient_user_id" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "related_entity_type" TEXT NOT NULL,
    "related_entity_id" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'OPEN',
    "escalated_at" TIMESTAMPTZ(3),
    "read_at" TIMESTAMPTZ(3),
    "acknowledged_at" TIMESTAMPTZ(3),
    "acknowledged_by_user_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurers" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact_channel" TEXT NOT NULL,
    "portal_url" TEXT,
    "default_turnaround_hours" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "insurers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "patient_id" TEXT NOT NULL,
    "insurer_id" TEXT NOT NULL,
    "service_code" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL,
    "promised_turnaround_hours" INTEGER NOT NULL,
    "insurer_reference" TEXT,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'REQUESTED',
    "next_chase_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_user_id" TEXT,
    "close_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_chase_tasks" (
    "id" TEXT NOT NULL,
    "clinic_id" TEXT NOT NULL,
    "approval_request_id" TEXT NOT NULL,
    "chase_date" DATE NOT NULL,
    "channel" TEXT,
    "contacted_person" TEXT,
    "insurer_reference" TEXT,
    "outcome" TEXT,
    "status" "ChaseTaskStatus" NOT NULL DEFAULT 'OPEN',
    "assigned_user_id" TEXT,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_chase_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clinics_slug_key" ON "clinics"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "clinics_whatsapp_phone_number_id_key" ON "clinics"("whatsapp_phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_memberships_clinic_id_user_id_key" ON "clinic_memberships"("clinic_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_memberships_clinic_id_id_key" ON "clinic_memberships"("clinic_id", "id");

-- CreateIndex
CREATE INDEX "audit_logs_clinic_id_entity_type_entity_id_created_at_idx" ON "audit_logs"("clinic_id", "entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_clinic_id_created_at_idx" ON "audit_logs"("clinic_id", "created_at");

-- CreateIndex
CREATE INDEX "patients_clinic_id_archived_at_idx" ON "patients"("clinic_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "patients_clinic_id_id_key" ON "patients"("clinic_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "patients_clinic_id_phone_e164_key" ON "patients"("clinic_id", "phone_e164");

-- CreateIndex
CREATE INDEX "patient_consents_clinic_id_patient_id_purpose_recorded_at_idx" ON "patient_consents"("clinic_id", "patient_id", "purpose", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "phone_tombstones_clinic_id_phone_hash_key" ON "phone_tombstones"("clinic_id", "phone_hash");

-- CreateIndex
CREATE INDEX "doctors_clinic_id_active_idx" ON "doctors"("clinic_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_clinic_id_id_key" ON "doctors"("clinic_id", "id");

-- CreateIndex
CREATE INDEX "appointments_clinic_id_starts_at_status_idx" ON "appointments"("clinic_id", "starts_at", "status");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_clinic_id_id_key" ON "appointments"("clinic_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_clinic_id_patient_id_starts_at_key" ON "appointments"("clinic_id", "patient_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "reminders_provider_message_id_key" ON "reminders"("provider_message_id");

-- CreateIndex
CREATE INDEX "reminders_clinic_id_send_date_status_idx" ON "reminders"("clinic_id", "send_date", "status");

-- CreateIndex
CREATE UNIQUE INDEX "reminders_clinic_id_id_key" ON "reminders"("clinic_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "message_events_provider_event_id_key" ON "message_events"("provider_event_id");

-- CreateIndex
CREATE INDEX "message_events_clinic_id_provider_message_id_idx" ON "message_events"("clinic_id", "provider_message_id");

-- CreateIndex
CREATE INDEX "message_events_clinic_id_needs_attention_occurred_at_idx" ON "message_events"("clinic_id", "needs_attention", "occurred_at");

-- CreateIndex
CREATE INDEX "message_events_clinic_id_occurred_at_idx" ON "message_events"("clinic_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "materials_clinic_id_id_key" ON "materials"("clinic_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_clinic_id_id_key" ON "suppliers"("clinic_id", "id");

-- CreateIndex
CREATE INDEX "stock_movements_clinic_id_material_id_occurred_at_idx" ON "stock_movements"("clinic_id", "material_id", "occurred_at");

-- CreateIndex
CREATE INDEX "material_price_observations_clinic_id_material_id_supplier__idx" ON "material_price_observations"("clinic_id", "material_id", "supplier_id", "currency_code", "observed_at", "created_at");

-- CreateIndex
CREATE INDEX "notifications_clinic_id_recipient_user_id_status_created_at_idx" ON "notifications"("clinic_id", "recipient_user_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_clinic_id_dedupe_key_key" ON "notifications"("clinic_id", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "insurers_clinic_id_id_key" ON "insurers"("clinic_id", "id");

-- CreateIndex
CREATE INDEX "approval_requests_clinic_id_status_requested_at_idx" ON "approval_requests"("clinic_id", "status", "requested_at");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_clinic_id_id_key" ON "approval_requests"("clinic_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_chase_tasks_clinic_id_approval_request_id_chase_da_key" ON "approval_chase_tasks"("clinic_id", "approval_request_id", "chase_date");

-- AddForeignKey
ALTER TABLE "clinic_memberships" ADD CONSTRAINT "clinic_memberships_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_memberships" ADD CONSTRAINT "clinic_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_clinic_id_actor_user_id_fkey" FOREIGN KEY ("clinic_id", "actor_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_clinic_id_patient_id_fkey" FOREIGN KEY ("clinic_id", "patient_id") REFERENCES "patients"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_clinic_id_recorded_by_user_id_fkey" FOREIGN KEY ("clinic_id", "recorded_by_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phone_tombstones" ADD CONSTRAINT "phone_tombstones_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phone_tombstones" ADD CONSTRAINT "phone_tombstones_clinic_id_tombstoned_by_user_id_fkey" FOREIGN KEY ("clinic_id", "tombstoned_by_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_patient_id_fkey" FOREIGN KEY ("clinic_id", "patient_id") REFERENCES "patients"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_doctor_id_fkey" FOREIGN KEY ("clinic_id", "doctor_id") REFERENCES "doctors"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_status_changed_by_user_id_fkey" FOREIGN KEY ("clinic_id", "status_changed_by_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_clinic_id_appointment_id_fkey" FOREIGN KEY ("clinic_id", "appointment_id") REFERENCES "appointments"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_clinic_id_patient_id_fkey" FOREIGN KEY ("clinic_id", "patient_id") REFERENCES "patients"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_events" ADD CONSTRAINT "message_events_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_events" ADD CONSTRAINT "message_events_clinic_id_reminder_id_fkey" FOREIGN KEY ("clinic_id", "reminder_id") REFERENCES "reminders"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_events" ADD CONSTRAINT "message_events_clinic_id_appointment_id_fkey" FOREIGN KEY ("clinic_id", "appointment_id") REFERENCES "appointments"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_events" ADD CONSTRAINT "message_events_clinic_id_patient_id_fkey" FOREIGN KEY ("clinic_id", "patient_id") REFERENCES "patients"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_events" ADD CONSTRAINT "message_events_clinic_id_attention_resolved_by_user_id_fkey" FOREIGN KEY ("clinic_id", "attention_resolved_by_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "materials" ADD CONSTRAINT "materials_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_clinic_id_material_id_fkey" FOREIGN KEY ("clinic_id", "material_id") REFERENCES "materials"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_clinic_id_actor_user_id_fkey" FOREIGN KEY ("clinic_id", "actor_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_price_observations" ADD CONSTRAINT "material_price_observations_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_price_observations" ADD CONSTRAINT "material_price_observations_clinic_id_material_id_fkey" FOREIGN KEY ("clinic_id", "material_id") REFERENCES "materials"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_price_observations" ADD CONSTRAINT "material_price_observations_clinic_id_supplier_id_fkey" FOREIGN KEY ("clinic_id", "supplier_id") REFERENCES "suppliers"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_price_observations" ADD CONSTRAINT "material_price_observations_clinic_id_created_by_user_id_fkey" FOREIGN KEY ("clinic_id", "created_by_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_price_alert_rules" ADD CONSTRAINT "material_price_alert_rules_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_price_alert_rules" ADD CONSTRAINT "material_price_alert_rules_clinic_id_material_id_fkey" FOREIGN KEY ("clinic_id", "material_id") REFERENCES "materials"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_clinic_id_recipient_user_id_fkey" FOREIGN KEY ("clinic_id", "recipient_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_clinic_id_acknowledged_by_user_id_fkey" FOREIGN KEY ("clinic_id", "acknowledged_by_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurers" ADD CONSTRAINT "insurers_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_clinic_id_patient_id_fkey" FOREIGN KEY ("clinic_id", "patient_id") REFERENCES "patients"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_clinic_id_insurer_id_fkey" FOREIGN KEY ("clinic_id", "insurer_id") REFERENCES "insurers"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_clinic_id_closed_by_user_id_fkey" FOREIGN KEY ("clinic_id", "closed_by_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_chase_tasks" ADD CONSTRAINT "approval_chase_tasks_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_chase_tasks" ADD CONSTRAINT "approval_chase_tasks_clinic_id_approval_request_id_fkey" FOREIGN KEY ("clinic_id", "approval_request_id") REFERENCES "approval_requests"("clinic_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_chase_tasks" ADD CONSTRAINT "approval_chase_tasks_clinic_id_assigned_user_id_fkey" FOREIGN KEY ("clinic_id", "assigned_user_id") REFERENCES "clinic_memberships"("clinic_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Custom PostgreSQL CHECK constraints (Spec 0002: AC-4, AC-7)
-- ============================================================================

ALTER TABLE "clinics"
  ADD CONSTRAINT "clinics_reminder_send_hour_check"
    CHECK ("reminder_send_hour" BETWEEN 0 AND 23),
  ADD CONSTRAINT "clinics_default_low_stock_threshold_check"
    CHECK ("default_low_stock_threshold" >= 0);

ALTER TABLE "patients"
  ADD CONSTRAINT "patients_phone_or_anonymized_check"
    CHECK ("anonymized_at" IS NOT NULL OR "phone_e164" IS NOT NULL);

ALTER TABLE "appointments"
  ADD CONSTRAINT "appointments_ends_after_starts_check"
    CHECK ("ends_at" IS NULL OR "ends_at" > "starts_at");

ALTER TABLE "materials"
  ADD CONSTRAINT "materials_low_stock_threshold_check"
    CHECK ("low_stock_threshold" IS NULL OR "low_stock_threshold" >= 0);

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_quantity_delta_nonzero_check"
    CHECK ("quantity_delta" <> 0),
  ADD CONSTRAINT "stock_movements_reason_nonempty_check"
    CHECK (length(trim("reason")) > 0);

ALTER TABLE "material_price_observations"
  ADD CONSTRAINT "material_price_observations_unit_price_minor_check"
    CHECK ("unit_price_minor" >= 0),
  ADD CONSTRAINT "material_price_observations_quantity_priced_check"
    CHECK ("quantity_priced" > 0),
  ADD CONSTRAINT "material_price_observations_currency_code_check"
    CHECK ("currency_code" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "material_price_observations_source_reference_nonempty_check"
    CHECK (length(trim("source_reference")) > 0);

ALTER TABLE "material_price_alert_rules"
  ADD CONSTRAINT "material_price_alert_rules_threshold_percent_check"
    CHECK ("threshold_percent" > 0);

ALTER TABLE "insurers"
  ADD CONSTRAINT "insurers_default_turnaround_hours_check"
    CHECK ("default_turnaround_hours" > 0);

ALTER TABLE "approval_requests"
  ADD CONSTRAINT "approval_requests_promised_turnaround_hours_check"
    CHECK ("promised_turnaround_hours" > 0),
  ADD CONSTRAINT "approval_requests_close_reason_required_check"
    CHECK (
      "status" NOT IN ('REJECTED', 'ABANDONED')
      OR ("close_reason" IS NOT NULL AND length(trim("close_reason")) > 0)
    ),
  ADD CONSTRAINT "approval_requests_closed_at_consistency_check"
    CHECK (
      ("status" IN ('APPROVED', 'REJECTED', 'ABANDONED') AND "closed_at" IS NOT NULL)
      OR ("status" IN ('REQUESTED', 'CHASING') AND "closed_at" IS NULL)
    );

-- ============================================================================
-- Custom PostgreSQL partial unique indexes (Spec 0002: AC-5, AC-6)
-- ============================================================================

CREATE UNIQUE INDEX "reminders_scheduled_idempotency_key"
  ON "reminders" ("clinic_id", "appointment_id", "template_name", "template_version", "send_date")
  WHERE "is_manual_resend" = false;

CREATE UNIQUE INDEX "materials_clinic_active_name_key"
  ON "materials" ("clinic_id", "name")
  WHERE "archived_at" IS NULL;

CREATE UNIQUE INDEX "suppliers_clinic_active_name_key"
  ON "suppliers" ("clinic_id", "name")
  WHERE "archived_at" IS NULL;

CREATE UNIQUE INDEX "material_price_alert_rules_clinic_default_key"
  ON "material_price_alert_rules" ("clinic_id")
  WHERE "material_id" IS NULL;

CREATE UNIQUE INDEX "material_price_alert_rules_clinic_material_key"
  ON "material_price_alert_rules" ("clinic_id", "material_id")
  WHERE "material_id" IS NOT NULL;

CREATE UNIQUE INDEX "notifications_open_low_stock_key"
  ON "notifications" ("clinic_id", "related_entity_id", "recipient_user_id")
  WHERE "type" = 'LOW_STOCK' AND "status" = 'OPEN';

CREATE UNIQUE INDEX "insurers_clinic_active_name_key"
  ON "insurers" ("clinic_id", "name")
  WHERE "active" = true;
