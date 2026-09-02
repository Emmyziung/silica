-- Retire any development-era administrator sessions that could not have
-- satisfied the MFA rules introduced by the authentication plan.
UPDATE "sessions"
   SET "revoked_at" = COALESCE("revoked_at", CURRENT_TIMESTAMP),
       "revocation_reason" = COALESCE("revocation_reason", 'MFA_REQUIRED')
 WHERE "role_snapshot" IN ('PLATFORM_ADMIN', 'SCHOOL_ADMIN')
   AND "mfa_authenticated_at" IS NULL;

-- Pre-authentication flows created before password proof was persisted are
-- deliberately made unusable rather than being upgraded with invented proof.
UPDATE "authentication_flows"
   SET "consumed_at" = GREATEST("created_at", CURRENT_TIMESTAMP)
 WHERE "purpose" IN ('LOGIN', 'STEP_UP', 'MFA_ENROLLMENT')
   AND "password_authenticated_at" IS NULL
   AND "consumed_at" IS NULL;

UPDATE "sessions"
   SET "revoked_at" = COALESCE("revoked_at", CURRENT_TIMESTAMP),
       "revocation_reason" = COALESCE("revocation_reason", 'LEGACY_RETIRED')
 WHERE "revoked_at" IS NULL
   AND (
       "absolute_expires_at" > "created_at" + CASE "role_snapshot"
           WHEN 'PLATFORM_ADMIN' THEN INTERVAL '8 hours'
           WHEN 'SCHOOL_ADMIN' THEN INTERVAL '8 hours'
           WHEN 'TEACHER' THEN INTERVAL '12 hours'
           WHEN 'STUDENT' THEN INTERVAL '12 hours'
       END
       OR "idle_expires_at" > "last_activity_at" + CASE "role_snapshot"
           WHEN 'PLATFORM_ADMIN' THEN INTERVAL '30 minutes'
           WHEN 'SCHOOL_ADMIN' THEN INTERVAL '30 minutes'
           WHEN 'TEACHER' THEN INTERVAL '60 minutes'
           WHEN 'STUDENT' THEN INTERVAL '60 minutes'
       END
       OR "password_authenticated_at" < "created_at" - INTERVAL '10 minutes'
       OR "password_authenticated_at" > "created_at" + INTERVAL '30 seconds'
       OR "mfa_authenticated_at" > "created_at" + INTERVAL '30 seconds'
   );

UPDATE "sessions"
   SET "revocation_reason" = 'LEGACY_RETIRED'
 WHERE "revoked_at" IS NOT NULL
   AND "revocation_reason" IS NULL;

UPDATE "sessions"
   SET "revocation_reason" = NULL
 WHERE "revoked_at" IS NULL
   AND "revocation_reason" IS NOT NULL;

ALTER TABLE "sessions"
    ADD CONSTRAINT "sessions_role_lifetime" CHECK (
        "revoked_at" IS NOT NULL OR (
        "absolute_expires_at" <= "created_at" + CASE "role_snapshot"
            WHEN 'PLATFORM_ADMIN' THEN INTERVAL '8 hours'
            WHEN 'SCHOOL_ADMIN' THEN INTERVAL '8 hours'
            WHEN 'TEACHER' THEN INTERVAL '12 hours'
            WHEN 'STUDENT' THEN INTERVAL '12 hours'
        END
        AND "idle_expires_at" <= "last_activity_at" + CASE "role_snapshot"
            WHEN 'PLATFORM_ADMIN' THEN INTERVAL '30 minutes'
            WHEN 'SCHOOL_ADMIN' THEN INTERVAL '30 minutes'
            WHEN 'TEACHER' THEN INTERVAL '60 minutes'
            WHEN 'STUDENT' THEN INTERVAL '60 minutes'
        END
        )
    ),
    ADD CONSTRAINT "sessions_authentication_time" CHECK (
        "revoked_at" IS NOT NULL OR (
        "password_authenticated_at" <= "created_at" + INTERVAL '30 seconds'
        AND "password_authenticated_at" >= "created_at" - INTERVAL '10 minutes'
        AND (
            "mfa_authenticated_at" IS NULL
            OR "mfa_authenticated_at" <= "created_at" + INTERVAL '30 seconds'
        )
        )
    ),
    ADD CONSTRAINT "sessions_active_administrator_mfa" CHECK (
        "revoked_at" IS NOT NULL
        OR "role_snapshot" NOT IN ('PLATFORM_ADMIN', 'SCHOOL_ADMIN')
        OR "mfa_authenticated_at" IS NOT NULL
    ),
    ADD CONSTRAINT "sessions_revocation_consistency" CHECK (
        (("revoked_at" IS NULL) = ("revocation_reason" IS NULL))
        AND ("revoked_at" IS NULL OR "revoked_at" >= "created_at")
    );

ALTER TABLE "authentication_flows"
    ADD CONSTRAINT "authentication_flows_password_proof" CHECK (
        "consumed_at" IS NOT NULL OR (
          (
            "purpose" IN ('LOGIN', 'STEP_UP', 'MFA_ENROLLMENT')
            AND "password_authenticated_at" IS NOT NULL
            AND "password_authenticated_at" >= "created_at" - INTERVAL '30 seconds'
            AND "password_authenticated_at" <= "created_at" + INTERVAL '30 seconds'
        ) OR (
            "purpose" NOT IN ('LOGIN', 'STEP_UP', 'MFA_ENROLLMENT')
            AND "password_authenticated_at" IS NULL
          )
        )
    );

CREATE OR REPLACE FUNCTION "enforce_session_role_snapshot"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    expected_role public."user_role";
    passkey_count integer;
    has_school_factor boolean;
BEGIN
    SELECT "role"
      INTO expected_role
      FROM public."users"
     WHERE "id" = NEW."user_id";

    IF NOT FOUND OR NEW."role_snapshot" IS DISTINCT FROM expected_role THEN
        RAISE EXCEPTION 'session role snapshot does not match its user'
            USING ERRCODE = '23514';
    END IF;

    IF NEW."revoked_at" IS NULL AND expected_role = 'PLATFORM_ADMIN' THEN
        SELECT COUNT(*)::integer
          INTO passkey_count
          FROM public."passkey_credentials"
         WHERE "user_id" = NEW."user_id"
           AND "school_id" IS NULL;

        IF passkey_count < 2 THEN
            RAISE EXCEPTION 'an active platform administrator session requires two passkeys'
                USING ERRCODE = '23514';
        END IF;
    ELSIF NEW."revoked_at" IS NULL AND expected_role = 'SCHOOL_ADMIN' THEN
        SELECT
            EXISTS (
                SELECT 1
                  FROM public."passkey_credentials"
                 WHERE "user_id" = NEW."user_id"
                   AND "school_id" = NEW."school_id"
            ) OR EXISTS (
                SELECT 1
                  FROM public."totp_credentials"
                 WHERE "user_id" = NEW."user_id"
                   AND "school_id" = NEW."school_id"
                   AND "confirmed_at" IS NOT NULL
            )
          INTO has_school_factor;

        IF NOT has_school_factor THEN
            RAISE EXCEPTION 'an active school administrator session requires an enrolled factor'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE FUNCTION "prevent_session_identity_mutation"()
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
       OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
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

CREATE TRIGGER "sessions_prevent_identity_mutation"
BEFORE UPDATE ON "sessions"
FOR EACH ROW EXECUTE FUNCTION "prevent_session_identity_mutation"();
