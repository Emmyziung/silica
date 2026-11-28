-- Module 5 binds step-up and factor enrollment to their initiating session,
-- introduces rotatable key identifiers, and hardens stored MFA material.

CREATE TYPE "authentication_mfa_method" AS ENUM (
    'PASSKEY', 'TOTP', 'RECOVERY_CODE'
);

ALTER TABLE "sessions"
    ADD COLUMN "mfa_method" "authentication_mfa_method";

ALTER TABLE "authentication_flows"
    ADD COLUMN "session_id" UUID;

ALTER TABLE "passkey_credentials"
    ADD COLUMN "aaguid" UUID;

ALTER TABLE "totp_credentials"
    DROP CONSTRAINT "totp_credentials_encryption_material",
    ALTER COLUMN "key_version" TYPE VARCHAR(16)
        USING "key_version"::text,
    ADD COLUMN "enrollment_flow_id" UUID,
    ADD COLUMN "enrollment_expires_at" TIMESTAMPTZ(3);

ALTER TABLE "recovery_codes"
    ADD COLUMN "key_version" VARCHAR(16);

-- These factor APIs did not exist before this migration. Preserve any
-- development-era rows as explicitly unusable records instead of pretending
-- that their former numeric keys can still decrypt or verify them.
UPDATE "totp_credentials"
   SET "key_version" = 'legacy-retired',
       "confirmed_at" = NULL,
       "last_used_time_step" = NULL;

UPDATE "recovery_codes"
   SET "key_version" = 'legacy-retired',
       "used_at" = COALESCE("used_at", CURRENT_TIMESTAMP);

ALTER TABLE "recovery_codes"
    ALTER COLUMN "key_version" SET NOT NULL;

-- Old administrator sessions predate method-level assurance. Revoke them
-- rather than inventing whether their MFA timestamp came from a passkey, TOTP,
-- or recovery code.
UPDATE "sessions"
   SET "revoked_at" = COALESCE("revoked_at", CURRENT_TIMESTAMP),
       "revocation_reason" = COALESCE("revocation_reason", 'SECURITY_STATE_CHANGED')
 WHERE "revoked_at" IS NULL
   AND "role_snapshot" IN ('PLATFORM_ADMIN', 'SCHOOL_ADMIN');

ALTER TABLE "sessions"
    DROP CONSTRAINT "sessions_active_administrator_mfa",
    ADD CONSTRAINT "sessions_mfa_assurance" CHECK (
        "revoked_at" IS NOT NULL OR (
            (
                "role_snapshot" = 'PLATFORM_ADMIN'
                AND "mfa_authenticated_at" IS NOT NULL
                AND "mfa_method" IN ('PASSKEY', 'RECOVERY_CODE')
            ) OR (
                "role_snapshot" = 'SCHOOL_ADMIN'
                AND "mfa_authenticated_at" IS NOT NULL
                AND "mfa_method" IS NOT NULL
            ) OR (
                "role_snapshot" IN ('TEACHER', 'STUDENT')
                AND "mfa_authenticated_at" IS NULL
                AND "mfa_method" IS NULL
            )
        )
    );

UPDATE "authentication_flows"
   SET "consumed_at" = GREATEST("created_at", CURRENT_TIMESTAMP)
 WHERE "purpose" = 'PLATFORM_BOOTSTRAP'
   AND "password_authenticated_at" IS NULL
   AND "consumed_at" IS NULL;

ALTER TABLE "authentication_flows"
    DROP CONSTRAINT "authentication_flows_password_proof",
    ADD CONSTRAINT "authentication_flows_password_proof" CHECK (
        "consumed_at" IS NOT NULL OR (
          (
            "purpose" IN ('LOGIN', 'STEP_UP', 'MFA_ENROLLMENT', 'PLATFORM_BOOTSTRAP')
            AND "password_authenticated_at" IS NOT NULL
            AND "password_authenticated_at" >= "created_at" - INTERVAL '30 seconds'
            AND "password_authenticated_at" <= "created_at" + INTERVAL '30 seconds'
          ) OR (
            "purpose" NOT IN ('LOGIN', 'STEP_UP', 'MFA_ENROLLMENT', 'PLATFORM_BOOTSTRAP')
            AND "password_authenticated_at" IS NULL
          )
        )
    ),
    ADD CONSTRAINT "authentication_flows_session_binding" CHECK (
        ("purpose" = 'STEP_UP' AND "session_id" IS NOT NULL)
        OR ("purpose" = 'MFA_ENROLLMENT')
        OR ("purpose" NOT IN ('STEP_UP', 'MFA_ENROLLMENT') AND "session_id" IS NULL)
    );

ALTER TABLE "passkey_credentials"
    DROP CONSTRAINT "passkey_credentials_material_not_empty",
    ADD CONSTRAINT "passkey_credentials_material_bounds" CHECK (
        octet_length("credential_id") BETWEEN 16 AND 1024
        AND octet_length("public_key") BETWEEN 16 AND 4096
    ),
    ADD CONSTRAINT "passkey_credentials_device_type" CHECK (
        "device_type" IS NULL OR "device_type" IN ('singleDevice', 'multiDevice')
    ),
    ADD CONSTRAINT "passkey_credentials_transports" CHECK (
        "transports" <@ ARRAY[
            'ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'
        ]::TEXT[]
    );

ALTER TABLE "totp_credentials"
    ADD CONSTRAINT "totp_credentials_encryption_material" CHECK (
        octet_length("encrypted_secret") BETWEEN 16 AND 128
        AND octet_length("encryption_nonce") = 12
        AND octet_length("encryption_tag") = 16
        AND "key_version" ~ '^[a-z0-9][a-z0-9._-]{0,15}$'
    ),
    ADD CONSTRAINT "totp_credentials_school_admin_only" CHECK (
        "school_id" IS NOT NULL
    ),
    ADD CONSTRAINT "totp_credentials_enrollment_state" CHECK (
        (
            "confirmed_at" IS NOT NULL
            AND "confirmed_at" >= "created_at"
            AND "enrollment_flow_id" IS NULL
            AND "enrollment_expires_at" IS NULL
        ) OR (
            "confirmed_at" IS NULL
            AND "enrollment_flow_id" IS NOT NULL
            AND "enrollment_expires_at" > "created_at"
        ) OR (
            "confirmed_at" IS NULL
            AND "enrollment_flow_id" IS NULL
            AND "enrollment_expires_at" IS NULL
            AND "key_version" = 'legacy-retired'
        )
    );

ALTER TABLE "recovery_codes"
    ADD CONSTRAINT "recovery_codes_key_version" CHECK (
        "key_version" ~ '^[a-z0-9][a-z0-9._-]{0,15}$'
    );

CREATE INDEX "authentication_flows_session_id_purpose_expires_at_idx"
    ON "authentication_flows"("session_id", "purpose", "expires_at");

CREATE UNIQUE INDEX "totp_credentials_enrollment_flow_id_key"
    ON "totp_credentials"("enrollment_flow_id");

ALTER TABLE "authentication_flows"
    ADD CONSTRAINT "authentication_flows_session_id_fkey"
    FOREIGN KEY ("session_id") REFERENCES "sessions"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "totp_credentials"
    ADD CONSTRAINT "totp_credentials_enrollment_flow_id_fkey"
    FOREIGN KEY ("enrollment_flow_id") REFERENCES "authentication_flows"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION "enforce_authentication_flow_session_scope"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    expected_user_id uuid;
    expected_school_id uuid;
    revoked_at timestamptz;
    idle_expires_at timestamptz;
    absolute_expires_at timestamptz;
BEGIN
    IF NEW."session_id" IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT "user_id", "school_id", "revoked_at", "idle_expires_at", "absolute_expires_at"
      INTO expected_user_id, expected_school_id, revoked_at, idle_expires_at, absolute_expires_at
      FROM public."sessions"
     WHERE "id" = NEW."session_id";

    IF NOT FOUND
       OR NEW."user_id" IS DISTINCT FROM expected_user_id
       OR NEW."school_id" IS DISTINCT FROM expected_school_id
       OR revoked_at IS NOT NULL
       OR idle_expires_at <= NEW."created_at"
       OR absolute_expires_at <= NEW."created_at"
       OR NEW."purpose" NOT IN ('STEP_UP', 'MFA_ENROLLMENT') THEN
        RAISE EXCEPTION 'authentication flow session scope is invalid'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "prevent_session_identity_mutation"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."user_id" IS DISTINCT FROM OLD."user_id"
       OR NEW."school_id" IS DISTINCT FROM OLD."school_id"
       OR NEW."token_hash" IS DISTINCT FROM OLD."token_hash"
       OR NEW."role_snapshot" IS DISTINCT FROM OLD."role_snapshot"
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at"
       OR NEW."password_authenticated_at" IS DISTINCT FROM OLD."password_authenticated_at"
       OR NEW."mfa_authenticated_at" IS DISTINCT FROM OLD."mfa_authenticated_at"
       OR NEW."mfa_method" IS DISTINCT FROM OLD."mfa_method" THEN
        RAISE EXCEPTION 'session identity is immutable; rotate by creating a new session'
            USING ERRCODE = '23514';
    END IF;

    IF OLD."revoked_at" IS NOT NULL AND NEW."revoked_at" IS NULL THEN
        RAISE EXCEPTION 'a revoked session cannot be restored'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "authentication_flows_enforce_session_scope"
BEFORE INSERT OR UPDATE OF "session_id", "user_id", "school_id", "purpose", "created_at"
ON "authentication_flows"
FOR EACH ROW EXECUTE FUNCTION "enforce_authentication_flow_session_scope"();

CREATE OR REPLACE FUNCTION "enforce_factor_role"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    expected_role public."user_role";
BEGIN
    SELECT "role" INTO expected_role
      FROM public."users"
     WHERE "id" = NEW."user_id";

    IF NOT FOUND OR expected_role NOT IN ('PLATFORM_ADMIN', 'SCHOOL_ADMIN') THEN
        RAISE EXCEPTION 'authentication factors require an administrator account'
            USING ERRCODE = '23514';
    END IF;

    IF TG_TABLE_NAME = 'totp_credentials' AND expected_role <> 'SCHOOL_ADMIN' THEN
        RAISE EXCEPTION 'TOTP is restricted to school administrators'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "passkey_credentials_enforce_factor_role"
BEFORE INSERT OR UPDATE OF "user_id" ON "passkey_credentials"
FOR EACH ROW EXECUTE FUNCTION "enforce_factor_role"();

CREATE TRIGGER "totp_credentials_enforce_factor_role"
BEFORE INSERT OR UPDATE OF "user_id" ON "totp_credentials"
FOR EACH ROW EXECUTE FUNCTION "enforce_factor_role"();

CREATE TRIGGER "recovery_codes_enforce_factor_role"
BEFORE INSERT OR UPDATE OF "user_id" ON "recovery_codes"
FOR EACH ROW EXECUTE FUNCTION "enforce_factor_role"();

CREATE OR REPLACE FUNCTION "protect_factor_identity"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF NEW."user_id" IS DISTINCT FROM OLD."user_id"
       OR NEW."school_id" IS DISTINCT FROM OLD."school_id"
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
        RAISE EXCEPTION 'authentication factor ownership is immutable'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "passkey_credentials_protect_identity"
BEFORE UPDATE OF "user_id", "school_id", "created_at" ON "passkey_credentials"
FOR EACH ROW EXECUTE FUNCTION "protect_factor_identity"();

CREATE TRIGGER "totp_credentials_protect_identity"
BEFORE UPDATE OF "user_id", "school_id", "created_at" ON "totp_credentials"
FOR EACH ROW EXECUTE FUNCTION "protect_factor_identity"();

CREATE TRIGGER "recovery_codes_protect_identity"
BEFORE UPDATE OF "user_id", "school_id", "created_at" ON "recovery_codes"
FOR EACH ROW EXECUTE FUNCTION "protect_factor_identity"();

CREATE OR REPLACE FUNCTION "prevent_factor_state_rollback"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF TG_TABLE_NAME = 'totp_credentials'
       AND OLD."confirmed_at" IS NOT NULL
       AND NEW."confirmed_at" IS NULL THEN
        RAISE EXCEPTION 'a confirmed TOTP credential cannot become pending'
            USING ERRCODE = '23514';
    END IF;

    IF TG_TABLE_NAME = 'recovery_codes'
       AND OLD."used_at" IS NOT NULL
       AND NEW."used_at" IS NULL THEN
        RAISE EXCEPTION 'a used recovery code cannot be restored'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "totp_credentials_prevent_state_rollback"
BEFORE UPDATE OF "confirmed_at" ON "totp_credentials"
FOR EACH ROW EXECUTE FUNCTION "prevent_factor_state_rollback"();

CREATE TRIGGER "recovery_codes_prevent_state_rollback"
BEFORE UPDATE OF "used_at" ON "recovery_codes"
FOR EACH ROW EXECUTE FUNCTION "prevent_factor_state_rollback"();
