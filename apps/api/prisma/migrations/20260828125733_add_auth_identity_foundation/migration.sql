-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('PLATFORM_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'STUDENT');

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('INVITED', 'PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "authentication_flow_purpose" AS ENUM ('LOGIN', 'STEP_UP', 'MFA_ENROLLMENT', 'ACCOUNT_RECOVERY', 'PLATFORM_BOOTSTRAP');

-- CreateEnum
CREATE TYPE "authentication_challenge_purpose" AS ENUM ('SCHOOL_EMAIL_VERIFICATION', 'ACCOUNT_ACTIVATION', 'PASSWORD_RECOVERY', 'EMAIL_CHANGE_CURRENT', 'EMAIL_CHANGE_NEW', 'WEBAUTHN_REGISTRATION', 'WEBAUTHN_AUTHENTICATION', 'PLATFORM_BOOTSTRAP');

-- CreateEnum
CREATE TYPE "email_outbox_kind" AS ENUM ('SCHOOL_EMAIL_VERIFICATION', 'ACCOUNT_ACTIVATION', 'PASSWORD_RECOVERY', 'EMAIL_CHANGE_CURRENT', 'EMAIL_CHANGE_NEW', 'SECURITY_ALERT');

-- CreateEnum
CREATE TYPE "email_outbox_status" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'DEAD_LETTER');

-- CreateEnum
CREATE TYPE "webhook_processing_status" AS ENUM ('RECEIVED', 'PROCESSED', 'REJECTED');

-- AlterTable
ALTER TABLE "schools" ALTER COLUMN "status" SET DEFAULT 'PENDING_EMAIL_VERIFICATION';

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID,
    "role" "user_role" NOT NULL,
    "status" "user_status" NOT NULL DEFAULT 'INVITED',
    "email" VARCHAR(320) NOT NULL,
    "normalized_email" VARCHAR(320) NOT NULL,
    "username" VARCHAR(64),
    "normalized_username" VARCHAR(64),
    "password_hash" TEXT,
    "email_verified_at" TIMESTAMPTZ(3),
    "password_changed_at" TIMESTAMPTZ(3),
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "school_id" UUID,
    "token_hash" BYTEA NOT NULL,
    "role_snapshot" "user_role" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idle_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "absolute_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "password_authenticated_at" TIMESTAMPTZ(3) NOT NULL,
    "mfa_authenticated_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revocation_reason" VARCHAR(64),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "authentication_flows" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "school_id" UUID,
    "purpose" "authentication_flow_purpose" NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "password_authenticated_at" TIMESTAMPTZ(3),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "authentication_flows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "authentication_challenges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "flow_id" UUID,
    "user_id" UUID NOT NULL,
    "school_id" UUID,
    "purpose" "authentication_challenge_purpose" NOT NULL,
    "secret_digest" BYTEA NOT NULL,
    "target_digest" BYTEA,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "authentication_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "passkey_credentials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "school_id" UUID,
    "name" VARCHAR(80) NOT NULL,
    "credential_id" BYTEA NOT NULL,
    "public_key" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "device_type" VARCHAR(32),
    "backed_up" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(3),

    CONSTRAINT "passkey_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "totp_credentials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "school_id" UUID,
    "encrypted_secret" BYTEA NOT NULL,
    "encryption_nonce" BYTEA NOT NULL,
    "encryption_tag" BYTEA NOT NULL,
    "key_version" SMALLINT NOT NULL,
    "last_used_time_step" BIGINT,
    "confirmed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "totp_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recovery_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "school_id" UUID,
    "code_digest" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_outbox_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID,
    "user_id" UUID,
    "kind" "email_outbox_kind" NOT NULL,
    "recipient_email" VARCHAR(320) NOT NULL,
    "template_alias" VARCHAR(100) NOT NULL,
    "template_model" JSONB NOT NULL,
    "status" "email_outbox_status" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "provider_message_id" VARCHAR(160),
    "sent_at" TIMESTAMPTZ(3),
    "last_error_code" VARCHAR(80),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_outbox_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_webhook_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "outbox_message_id" UUID,
    "event_fingerprint" BYTEA NOT NULL,
    "event_type" VARCHAR(64) NOT NULL,
    "provider_message_id" VARCHAR(160),
    "status" "webhook_processing_status" NOT NULL DEFAULT 'RECEIVED',
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "email_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_limit_buckets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID,
    "policy" VARCHAR(64) NOT NULL,
    "key_digest" BYTEA NOT NULL,
    "window_started_at" TIMESTAMPTZ(3) NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "blocked_until" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID,
    "actor_user_id" UUID,
    "subject_user_id" UUID,
    "session_id" UUID,
    "event_type" VARCHAR(64) NOT NULL,
    "outcome" VARCHAR(32) NOT NULL,
    "request_id" VARCHAR(128),
    "ip_digest" BYTEA,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "users_school_id_status_idx" ON "users"("school_id", "status");

-- CreateIndex
CREATE INDEX "users_school_id_normalized_email_idx" ON "users"("school_id", "normalized_email");

-- CreateIndex
CREATE INDEX "users_school_id_normalized_username_idx" ON "users"("school_id", "normalized_username");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_revoked_at_absolute_expires_at_idx" ON "sessions"("user_id", "revoked_at", "absolute_expires_at");

-- CreateIndex
CREATE INDEX "sessions_school_id_revoked_at_idx" ON "sessions"("school_id", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "authentication_flows_token_hash_key" ON "authentication_flows"("token_hash");

-- CreateIndex
CREATE INDEX "authentication_flows_user_id_purpose_expires_at_idx" ON "authentication_flows"("user_id", "purpose", "expires_at");

-- CreateIndex
CREATE INDEX "authentication_flows_school_id_purpose_expires_at_idx" ON "authentication_flows"("school_id", "purpose", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "authentication_challenges_secret_digest_key" ON "authentication_challenges"("secret_digest");

-- CreateIndex
CREATE INDEX "authentication_challenges_user_id_purpose_expires_at_idx" ON "authentication_challenges"("user_id", "purpose", "expires_at");

-- CreateIndex
CREATE INDEX "authentication_challenges_school_id_purpose_expires_at_idx" ON "authentication_challenges"("school_id", "purpose", "expires_at");

-- CreateIndex
CREATE INDEX "authentication_challenges_flow_id_purpose_idx" ON "authentication_challenges"("flow_id", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "passkey_credentials_credential_id_key" ON "passkey_credentials"("credential_id");

-- CreateIndex
CREATE INDEX "passkey_credentials_user_id_idx" ON "passkey_credentials"("user_id");

-- CreateIndex
CREATE INDEX "passkey_credentials_school_id_user_id_idx" ON "passkey_credentials"("school_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "totp_credentials_user_id_key" ON "totp_credentials"("user_id");

-- CreateIndex
CREATE INDEX "totp_credentials_school_id_user_id_idx" ON "totp_credentials"("school_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "recovery_codes_code_digest_key" ON "recovery_codes"("code_digest");

-- CreateIndex
CREATE INDEX "recovery_codes_user_id_used_at_idx" ON "recovery_codes"("user_id", "used_at");

-- CreateIndex
CREATE INDEX "recovery_codes_school_id_user_id_idx" ON "recovery_codes"("school_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_outbox_messages_provider_message_id_key" ON "email_outbox_messages"("provider_message_id");

-- CreateIndex
CREATE INDEX "email_outbox_messages_status_next_attempt_at_idx" ON "email_outbox_messages"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "email_outbox_messages_school_id_created_at_idx" ON "email_outbox_messages"("school_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "email_webhook_events_event_fingerprint_key" ON "email_webhook_events"("event_fingerprint");

-- CreateIndex
CREATE INDEX "email_webhook_events_provider_message_id_idx" ON "email_webhook_events"("provider_message_id");

-- CreateIndex
CREATE INDEX "email_webhook_events_status_received_at_idx" ON "email_webhook_events"("status", "received_at");

-- CreateIndex
CREATE INDEX "rate_limit_buckets_school_id_policy_window_started_at_idx" ON "rate_limit_buckets"("school_id", "policy", "window_started_at");

-- CreateIndex
CREATE UNIQUE INDEX "rate_limit_buckets_policy_key_digest_window_started_at_key" ON "rate_limit_buckets"("policy", "key_digest", "window_started_at");

-- CreateIndex
CREATE INDEX "security_events_school_id_created_at_idx" ON "security_events"("school_id", "created_at");

-- CreateIndex
CREATE INDEX "security_events_actor_user_id_created_at_idx" ON "security_events"("actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "security_events_subject_user_id_created_at_idx" ON "security_events"("subject_user_id", "created_at");

-- CreateIndex
CREATE INDEX "security_events_event_type_created_at_idx" ON "security_events"("event_type", "created_at");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "authentication_flows" ADD CONSTRAINT "authentication_flows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "authentication_flows" ADD CONSTRAINT "authentication_flows_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "authentication_challenges" ADD CONSTRAINT "authentication_challenges_flow_id_fkey" FOREIGN KEY ("flow_id") REFERENCES "authentication_flows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "authentication_challenges" ADD CONSTRAINT "authentication_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "authentication_challenges" ADD CONSTRAINT "authentication_challenges_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "passkey_credentials" ADD CONSTRAINT "passkey_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "passkey_credentials" ADD CONSTRAINT "passkey_credentials_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "totp_credentials" ADD CONSTRAINT "totp_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "totp_credentials" ADD CONSTRAINT "totp_credentials_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recovery_codes" ADD CONSTRAINT "recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recovery_codes" ADD CONSTRAINT "recovery_codes_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_outbox_messages" ADD CONSTRAINT "email_outbox_messages_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_outbox_messages" ADD CONSTRAINT "email_outbox_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_webhook_events" ADD CONSTRAINT "email_webhook_events_outbox_message_id_fkey" FOREIGN KEY ("outbox_message_id") REFERENCES "email_outbox_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_limit_buckets" ADD CONSTRAINT "rate_limit_buckets_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_subject_user_id_fkey" FOREIGN KEY ("subject_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Module 1 database invariants that Prisma cannot express.
ALTER TABLE "users"
    ADD CONSTRAINT "users_role_school_scope" CHECK (
        ("role" = 'PLATFORM_ADMIN' AND "school_id" IS NULL)
        OR ("role" <> 'PLATFORM_ADMIN' AND "school_id" IS NOT NULL)
    ),
    ADD CONSTRAINT "users_email_canonical" CHECK (
        "email" = btrim("email")
        AND char_length("email") > 0
        AND "normalized_email" = lower("email")
    ),
    ADD CONSTRAINT "users_student_username" CHECK (
        (
            "role" = 'STUDENT'
            AND "username" IS NOT NULL
            AND "normalized_username" IS NOT NULL
        ) OR (
            "role" <> 'STUDENT'
            AND "username" IS NULL
            AND "normalized_username" IS NULL
        )
    ),
    ADD CONSTRAINT "users_username_canonical" CHECK (
        "username" IS NULL OR (
            "username" = btrim("username")
            AND "normalized_username" = lower("username")
            AND "normalized_username" ~ '^[a-z0-9][a-z0-9._-]{2,63}$'
        )
    ),
    ADD CONSTRAINT "users_active_credentials" CHECK (
        "status" <> 'ACTIVE'
        OR (
            "password_hash" IS NOT NULL
            AND "email_verified_at" IS NOT NULL
        )
    );

CREATE UNIQUE INDEX "users_school_email_key"
    ON "users"("school_id", "normalized_email")
    WHERE "school_id" IS NOT NULL;

CREATE UNIQUE INDEX "users_platform_email_key"
    ON "users"("normalized_email")
    WHERE "school_id" IS NULL;

CREATE UNIQUE INDEX "users_school_username_key"
    ON "users"("school_id", "normalized_username")
    WHERE "normalized_username" IS NOT NULL;

ALTER TABLE "sessions"
    ADD CONSTRAINT "sessions_token_hash_length" CHECK (octet_length("token_hash") = 32),
    ADD CONSTRAINT "sessions_expiry_order" CHECK (
        "created_at" <= "last_activity_at"
        AND "last_activity_at" < "idle_expires_at"
        AND "idle_expires_at" <= "absolute_expires_at"
    ),
    ADD CONSTRAINT "sessions_mfa_order" CHECK (
        "mfa_authenticated_at" IS NULL
        OR "mfa_authenticated_at" >= "password_authenticated_at"
    );

ALTER TABLE "authentication_flows"
    ADD CONSTRAINT "authentication_flows_token_hash_length" CHECK (octet_length("token_hash") = 32),
    ADD CONSTRAINT "authentication_flows_attempts" CHECK (
        "max_attempts" > 0
        AND "attempt_count" >= 0
        AND "attempt_count" <= "max_attempts"
    ),
    ADD CONSTRAINT "authentication_flows_expiry" CHECK ("expires_at" > "created_at"),
    ADD CONSTRAINT "authentication_flows_consumption" CHECK (
        "consumed_at" IS NULL OR "consumed_at" >= "created_at"
    );

ALTER TABLE "authentication_challenges"
    ADD CONSTRAINT "authentication_challenges_digest_length" CHECK (octet_length("secret_digest") = 32),
    ADD CONSTRAINT "authentication_challenges_target_digest_length" CHECK (
        "target_digest" IS NULL OR octet_length("target_digest") = 32
    ),
    ADD CONSTRAINT "authentication_challenges_attempts" CHECK (
        "max_attempts" > 0
        AND "attempt_count" >= 0
        AND "attempt_count" <= "max_attempts"
    ),
    ADD CONSTRAINT "authentication_challenges_expiry" CHECK ("expires_at" > "created_at"),
    ADD CONSTRAINT "authentication_challenges_consumption" CHECK (
        "consumed_at" IS NULL OR "consumed_at" >= "created_at"
    );

ALTER TABLE "passkey_credentials"
    ADD CONSTRAINT "passkey_credentials_name_not_blank" CHECK (char_length(btrim("name")) > 0),
    ADD CONSTRAINT "passkey_credentials_material_not_empty" CHECK (
        octet_length("credential_id") > 0 AND octet_length("public_key") > 0
    ),
    ADD CONSTRAINT "passkey_credentials_counter_nonnegative" CHECK ("counter" >= 0);

ALTER TABLE "totp_credentials"
    ADD CONSTRAINT "totp_credentials_encryption_material" CHECK (
        octet_length("encrypted_secret") > 0
        AND octet_length("encryption_nonce") = 12
        AND octet_length("encryption_tag") = 16
        AND "key_version" > 0
    ),
    ADD CONSTRAINT "totp_credentials_time_step_nonnegative" CHECK (
        "last_used_time_step" IS NULL OR "last_used_time_step" >= 0
    );

ALTER TABLE "recovery_codes"
    ADD CONSTRAINT "recovery_codes_digest_length" CHECK (octet_length("code_digest") = 32),
    ADD CONSTRAINT "recovery_codes_usage_order" CHECK (
        "used_at" IS NULL OR "used_at" >= "created_at"
    );

ALTER TABLE "email_outbox_messages"
    ADD CONSTRAINT "email_outbox_recipient_not_blank" CHECK (
        "recipient_email" = btrim("recipient_email")
        AND char_length("recipient_email") > 0
    ),
    ADD CONSTRAINT "email_outbox_template_not_blank" CHECK (char_length(btrim("template_alias")) > 0),
    ADD CONSTRAINT "email_outbox_template_model_object" CHECK (jsonb_typeof("template_model") = 'object'),
    ADD CONSTRAINT "email_outbox_attempts_nonnegative" CHECK ("attempt_count" >= 0);

ALTER TABLE "email_webhook_events"
    ADD CONSTRAINT "email_webhook_fingerprint_length" CHECK (octet_length("event_fingerprint") = 32),
    ADD CONSTRAINT "email_webhook_type_not_blank" CHECK (char_length(btrim("event_type")) > 0),
    ADD CONSTRAINT "email_webhook_processing_order" CHECK (
        "processed_at" IS NULL OR "processed_at" >= "received_at"
    );

ALTER TABLE "rate_limit_buckets"
    ADD CONSTRAINT "rate_limit_policy_not_blank" CHECK (char_length(btrim("policy")) > 0),
    ADD CONSTRAINT "rate_limit_key_digest_length" CHECK (octet_length("key_digest") = 32),
    ADD CONSTRAINT "rate_limit_attempts_nonnegative" CHECK ("attempt_count" >= 0);

ALTER TABLE "security_events"
    ADD CONSTRAINT "security_events_type_not_blank" CHECK (char_length(btrim("event_type")) > 0),
    ADD CONSTRAINT "security_events_outcome_not_blank" CHECK (char_length(btrim("outcome")) > 0),
    ADD CONSTRAINT "security_events_ip_digest_length" CHECK (
        "ip_digest" IS NULL OR octet_length("ip_digest") = 32
    ),
    ADD CONSTRAINT "security_events_metadata_object" CHECK (
        "metadata" IS NULL OR jsonb_typeof("metadata") = 'object'
    );

-- Child authentication records must always inherit the user's database tenant.
CREATE FUNCTION "enforce_user_school_scope"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    expected_school_id uuid;
BEGIN
    SELECT "school_id"
      INTO expected_school_id
      FROM public."users"
     WHERE "id" = NEW."user_id";

    IF NOT FOUND OR NEW."school_id" IS DISTINCT FROM expected_school_id THEN
        RAISE EXCEPTION 'authentication record school scope does not match its user'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE FUNCTION "enforce_session_role_snapshot"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    expected_role public."user_role";
BEGIN
    SELECT "role"
      INTO expected_role
      FROM public."users"
     WHERE "id" = NEW."user_id";

    IF NOT FOUND OR NEW."role_snapshot" IS DISTINCT FROM expected_role THEN
        RAISE EXCEPTION 'session role snapshot does not match its user'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE FUNCTION "enforce_challenge_flow_scope"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    expected_user_id uuid;
    expected_school_id uuid;
BEGIN
    IF NEW."flow_id" IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT "user_id", "school_id"
      INTO expected_user_id, expected_school_id
      FROM public."authentication_flows"
     WHERE "id" = NEW."flow_id";

    IF NOT FOUND
       OR NEW."user_id" IS DISTINCT FROM expected_user_id
       OR NEW."school_id" IS DISTINCT FROM expected_school_id THEN
        RAISE EXCEPTION 'authentication challenge scope does not match its flow'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "sessions_enforce_user_school_scope"
BEFORE INSERT OR UPDATE OF "user_id", "school_id" ON "sessions"
FOR EACH ROW EXECUTE FUNCTION "enforce_user_school_scope"();

CREATE TRIGGER "sessions_enforce_role_snapshot"
BEFORE INSERT OR UPDATE OF "user_id", "role_snapshot" ON "sessions"
FOR EACH ROW EXECUTE FUNCTION "enforce_session_role_snapshot"();

CREATE TRIGGER "authentication_flows_enforce_user_school_scope"
BEFORE INSERT OR UPDATE OF "user_id", "school_id" ON "authentication_flows"
FOR EACH ROW EXECUTE FUNCTION "enforce_user_school_scope"();

CREATE TRIGGER "authentication_challenges_enforce_user_school_scope"
BEFORE INSERT OR UPDATE OF "user_id", "school_id" ON "authentication_challenges"
FOR EACH ROW EXECUTE FUNCTION "enforce_user_school_scope"();

CREATE TRIGGER "authentication_challenges_enforce_flow_scope"
BEFORE INSERT OR UPDATE OF "flow_id", "user_id", "school_id" ON "authentication_challenges"
FOR EACH ROW EXECUTE FUNCTION "enforce_challenge_flow_scope"();

CREATE TRIGGER "passkey_credentials_enforce_user_school_scope"
BEFORE INSERT OR UPDATE OF "user_id", "school_id" ON "passkey_credentials"
FOR EACH ROW EXECUTE FUNCTION "enforce_user_school_scope"();

CREATE TRIGGER "totp_credentials_enforce_user_school_scope"
BEFORE INSERT OR UPDATE OF "user_id", "school_id" ON "totp_credentials"
FOR EACH ROW EXECUTE FUNCTION "enforce_user_school_scope"();

CREATE TRIGGER "recovery_codes_enforce_user_school_scope"
BEFORE INSERT OR UPDATE OF "user_id", "school_id" ON "recovery_codes"
FOR EACH ROW EXECUTE FUNCTION "enforce_user_school_scope"();

-- Local and production provisioning must create these non-login group roles.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'silica_tenant_runtime')
       OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'silica_management_runtime') THEN
        RAISE EXCEPTION 'database runtime group roles are missing; run the database provisioning step before this migration';
    END IF;
END;
$$;

CREATE FUNCTION "current_silica_tenant_id"()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
    SELECT nullif(current_setting('app.current_tenant_id', true), '')::uuid
$$;

REVOKE ALL ON FUNCTION "current_silica_tenant_id"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "current_silica_tenant_id"() TO silica_tenant_runtime;

DO $$
DECLARE
    tenant_table text;
BEGIN
    FOREACH tenant_table IN ARRAY ARRAY[
        'users',
        'sessions',
        'authentication_flows',
        'authentication_challenges',
        'passkey_credentials',
        'totp_credentials',
        'recovery_codes',
        'email_outbox_messages',
        'rate_limit_buckets',
        'security_events'
    ]
    LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON %I TO silica_tenant_runtime USING (school_id = current_silica_tenant_id()) WITH CHECK (school_id = current_silica_tenant_id())',
            tenant_table
        );
        EXECUTE format(
            'CREATE POLICY management_access ON %I TO silica_management_runtime USING (true) WITH CHECK (true)',
            tenant_table
        );
    END LOOP;
END;
$$;

GRANT SELECT ON "schools" TO silica_tenant_runtime;
REVOKE INSERT, UPDATE, DELETE ON "schools" FROM silica_tenant_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "schools" TO silica_management_runtime;

REVOKE ALL ON "email_webhook_events" FROM silica_tenant_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON "email_webhook_events" TO silica_management_runtime;

REVOKE UPDATE, DELETE ON "security_events" FROM silica_tenant_runtime, silica_management_runtime;
GRANT SELECT, INSERT ON "security_events" TO silica_tenant_runtime, silica_management_runtime;

REVOKE UPDATE, DELETE ON "email_outbox_messages" FROM silica_tenant_runtime;
GRANT SELECT, INSERT ON "email_outbox_messages" TO silica_tenant_runtime;
