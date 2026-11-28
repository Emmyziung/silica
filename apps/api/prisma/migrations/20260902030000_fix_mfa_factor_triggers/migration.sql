-- Check the trigger's table before referencing fields specific to that table.
CREATE OR REPLACE FUNCTION "prevent_factor_state_rollback"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF TG_TABLE_NAME = 'totp_credentials' THEN
        IF OLD."confirmed_at" IS NOT NULL AND NEW."confirmed_at" IS NULL THEN
            RAISE EXCEPTION 'a confirmed TOTP credential cannot become pending'
                USING ERRCODE = '23514';
        END IF;
    ELSIF TG_TABLE_NAME = 'recovery_codes' THEN
        IF OLD."used_at" IS NOT NULL AND NEW."used_at" IS NULL THEN
            RAISE EXCEPTION 'a used recovery code cannot be restored'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- PostgreSQL accepts an unknown CHECK result. Retire any platform sessions
-- that passed the original check without a recorded authentication method.
UPDATE "sessions"
   SET "revoked_at" = GREATEST("created_at", CURRENT_TIMESTAMP),
       "revocation_reason" = 'SECURITY_STATE_CHANGED'
 WHERE "revoked_at" IS NULL
   AND "role_snapshot" = 'PLATFORM_ADMIN'
   AND "mfa_method" IS NULL;

ALTER TABLE "sessions"
    ADD CONSTRAINT "sessions_platform_mfa_method_required" CHECK (
        "revoked_at" IS NOT NULL
        OR "role_snapshot" <> 'PLATFORM_ADMIN'
        OR "mfa_method" IS NOT NULL
    );
