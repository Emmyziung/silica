-- Expand the flow vocabulary before challenge-flow binding is made mandatory.
ALTER TYPE "authentication_flow_purpose" ADD VALUE 'SCHOOL_REGISTRATION';
ALTER TYPE "authentication_flow_purpose" ADD VALUE 'ACCOUNT_ACTIVATION';
ALTER TYPE "authentication_flow_purpose" ADD VALUE 'EMAIL_CHANGE';

ALTER TABLE "authentication_challenges"
    ADD COLUMN "secret_key_version" VARCHAR(16);

-- Authentication was not yet exposed when this migration was introduced.
-- Retire any development-era flows/challenges because their former nullable
-- bindings cannot be reconstructed safely. Backfill structurally valid values
-- so the stronger constraints can be applied without deleting audit evidence.
UPDATE "authentication_flows"
   SET "consumed_at" = GREATEST("created_at", CURRENT_TIMESTAMP)
 WHERE "consumed_at" IS NULL;

CREATE TEMPORARY TABLE "challenge_flow_backfill" (
    "challenge_id" UUID PRIMARY KEY,
    "flow_id" UUID NOT NULL
);

INSERT INTO "challenge_flow_backfill" ("challenge_id", "flow_id")
SELECT "id", gen_random_uuid()
  FROM "authentication_challenges"
 WHERE "flow_id" IS NULL;

INSERT INTO "authentication_flows" (
    "id",
    "user_id",
    "school_id",
    "purpose",
    "token_hash",
    "attempt_count",
    "max_attempts",
    "expires_at",
    "consumed_at",
    "created_at"
)
SELECT
    backfill."flow_id",
    challenge."user_id",
    challenge."school_id",
    CASE challenge."purpose"
        WHEN 'SCHOOL_EMAIL_VERIFICATION' THEN 'SCHOOL_REGISTRATION'::"authentication_flow_purpose"
        WHEN 'ACCOUNT_ACTIVATION' THEN 'ACCOUNT_ACTIVATION'::"authentication_flow_purpose"
        WHEN 'PASSWORD_RECOVERY' THEN 'ACCOUNT_RECOVERY'::"authentication_flow_purpose"
        WHEN 'EMAIL_CHANGE_CURRENT' THEN 'EMAIL_CHANGE'::"authentication_flow_purpose"
        WHEN 'EMAIL_CHANGE_NEW' THEN 'EMAIL_CHANGE'::"authentication_flow_purpose"
        WHEN 'WEBAUTHN_REGISTRATION' THEN 'MFA_ENROLLMENT'::"authentication_flow_purpose"
        WHEN 'WEBAUTHN_AUTHENTICATION' THEN 'LOGIN'::"authentication_flow_purpose"
        WHEN 'PLATFORM_BOOTSTRAP' THEN 'PLATFORM_BOOTSTRAP'::"authentication_flow_purpose"
    END,
    uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()),
    LEAST(challenge."attempt_count", 5),
    LEAST(challenge."max_attempts", 5),
    challenge."expires_at",
    GREATEST(challenge."created_at", CURRENT_TIMESTAMP),
    challenge."created_at"
FROM "challenge_flow_backfill" AS backfill
JOIN "authentication_challenges" AS challenge
  ON challenge."id" = backfill."challenge_id";

UPDATE "authentication_challenges" AS challenge
   SET "flow_id" = backfill."flow_id"
  FROM "challenge_flow_backfill" AS backfill
 WHERE challenge."id" = backfill."challenge_id";

DROP TABLE "challenge_flow_backfill";

UPDATE "authentication_challenges"
   SET "target_digest" = COALESCE(
           "target_digest",
           uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())
       ),
       "secret_key_version" = CASE
           WHEN "purpose" IN ('EMAIL_CHANGE_CURRENT', 'EMAIL_CHANGE_NEW')
               THEN COALESCE("secret_key_version", 'legacy-retired')
           ELSE NULL
       END,
       "consumed_at" = GREATEST("created_at", CURRENT_TIMESTAMP)
 WHERE "consumed_at" IS NULL
    OR "target_digest" IS NULL
    OR (
        "purpose" IN ('EMAIL_CHANGE_CURRENT', 'EMAIL_CHANGE_NEW')
        AND "secret_key_version" IS NULL
    );

ALTER TABLE "authentication_challenges"
    ALTER COLUMN "flow_id" SET NOT NULL,
    ALTER COLUMN "target_digest" SET NOT NULL;

UPDATE "authentication_flows"
   SET "attempt_count" = LEAST("attempt_count", 5),
       "max_attempts" = LEAST("max_attempts", 5),
       "expires_at" = LEAST(
           "expires_at",
           "created_at" + CASE "purpose"
               WHEN 'SCHOOL_REGISTRATION' THEN INTERVAL '24 hours'
               WHEN 'ACCOUNT_ACTIVATION' THEN INTERVAL '24 hours'
               WHEN 'LOGIN' THEN INTERVAL '5 minutes'
               WHEN 'STEP_UP' THEN INTERVAL '5 minutes'
               WHEN 'MFA_ENROLLMENT' THEN INTERVAL '5 minutes'
               WHEN 'ACCOUNT_RECOVERY' THEN INTERVAL '15 minutes'
               WHEN 'EMAIL_CHANGE' THEN INTERVAL '10 minutes'
               WHEN 'PLATFORM_BOOTSTRAP' THEN INTERVAL '15 minutes'
           END
       );

UPDATE "authentication_challenges"
   SET "attempt_count" = LEAST("attempt_count", 5),
       "max_attempts" = LEAST("max_attempts", 5),
       "expires_at" = LEAST(
           "expires_at",
           "created_at" + CASE "purpose"
               WHEN 'SCHOOL_EMAIL_VERIFICATION' THEN INTERVAL '24 hours'
               WHEN 'ACCOUNT_ACTIVATION' THEN INTERVAL '24 hours'
               WHEN 'PASSWORD_RECOVERY' THEN INTERVAL '15 minutes'
               WHEN 'EMAIL_CHANGE_CURRENT' THEN INTERVAL '10 minutes'
               WHEN 'EMAIL_CHANGE_NEW' THEN INTERVAL '10 minutes'
               WHEN 'WEBAUTHN_REGISTRATION' THEN INTERVAL '5 minutes'
               WHEN 'WEBAUTHN_AUTHENTICATION' THEN INTERVAL '5 minutes'
               WHEN 'PLATFORM_BOOTSTRAP' THEN INTERVAL '15 minutes'
           END
       );

ALTER TABLE "authentication_flows"
    DROP CONSTRAINT "authentication_flows_attempts",
    ADD CONSTRAINT "authentication_flows_attempts" CHECK (
        "max_attempts" > 0
        AND "max_attempts" <= 5
        AND "attempt_count" >= 0
        AND "attempt_count" <= "max_attempts"
    ),
    ADD CONSTRAINT "authentication_flows_lifetime" CHECK (
        "expires_at" <= "created_at" + CASE "purpose"
            WHEN 'SCHOOL_REGISTRATION' THEN INTERVAL '24 hours'
            WHEN 'ACCOUNT_ACTIVATION' THEN INTERVAL '24 hours'
            WHEN 'LOGIN' THEN INTERVAL '5 minutes'
            WHEN 'STEP_UP' THEN INTERVAL '5 minutes'
            WHEN 'MFA_ENROLLMENT' THEN INTERVAL '5 minutes'
            WHEN 'ACCOUNT_RECOVERY' THEN INTERVAL '15 minutes'
            WHEN 'EMAIL_CHANGE' THEN INTERVAL '10 minutes'
            WHEN 'PLATFORM_BOOTSTRAP' THEN INTERVAL '15 minutes'
        END
    );

ALTER TABLE "authentication_challenges"
    DROP CONSTRAINT "authentication_challenges_target_digest_length",
    DROP CONSTRAINT "authentication_challenges_attempts",
    ADD CONSTRAINT "authentication_challenges_target_digest_length" CHECK (
        octet_length("target_digest") = 32
    ),
    ADD CONSTRAINT "authentication_challenges_attempts" CHECK (
        "max_attempts" > 0
        AND "max_attempts" <= 5
        AND "attempt_count" >= 0
        AND "attempt_count" <= "max_attempts"
    ),
    ADD CONSTRAINT "authentication_challenges_key_version" CHECK (
        (
            "purpose" IN ('EMAIL_CHANGE_CURRENT', 'EMAIL_CHANGE_NEW')
            AND "secret_key_version" ~ '^[a-z0-9][a-z0-9._-]{0,15}$'
        ) OR (
            "purpose" NOT IN ('EMAIL_CHANGE_CURRENT', 'EMAIL_CHANGE_NEW')
            AND "secret_key_version" IS NULL
        )
    ),
    ADD CONSTRAINT "authentication_challenges_lifetime" CHECK (
        "expires_at" <= "created_at" + CASE "purpose"
            WHEN 'SCHOOL_EMAIL_VERIFICATION' THEN INTERVAL '24 hours'
            WHEN 'ACCOUNT_ACTIVATION' THEN INTERVAL '24 hours'
            WHEN 'PASSWORD_RECOVERY' THEN INTERVAL '15 minutes'
            WHEN 'EMAIL_CHANGE_CURRENT' THEN INTERVAL '10 minutes'
            WHEN 'EMAIL_CHANGE_NEW' THEN INTERVAL '10 minutes'
            WHEN 'WEBAUTHN_REGISTRATION' THEN INTERVAL '5 minutes'
            WHEN 'WEBAUTHN_AUTHENTICATION' THEN INTERVAL '5 minutes'
            WHEN 'PLATFORM_BOOTSTRAP' THEN INTERVAL '15 minutes'
        END
    );

CREATE OR REPLACE FUNCTION "enforce_challenge_flow_scope"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    expected_user_id uuid;
    expected_school_id uuid;
    expected_flow_purpose public."authentication_flow_purpose";
    expected_flow_expiry timestamptz;
BEGIN
    SELECT "user_id", "school_id", "purpose", "expires_at"
      INTO expected_user_id, expected_school_id, expected_flow_purpose, expected_flow_expiry
      FROM public."authentication_flows"
     WHERE "id" = NEW."flow_id";

    IF NOT FOUND
       OR NEW."user_id" IS DISTINCT FROM expected_user_id
       OR NEW."school_id" IS DISTINCT FROM expected_school_id
       OR NEW."expires_at" > expected_flow_expiry
       OR NOT (
            (NEW."purpose" = 'SCHOOL_EMAIL_VERIFICATION' AND expected_flow_purpose = 'SCHOOL_REGISTRATION')
         OR (NEW."purpose" = 'ACCOUNT_ACTIVATION' AND expected_flow_purpose = 'ACCOUNT_ACTIVATION')
         OR (NEW."purpose" = 'PASSWORD_RECOVERY' AND expected_flow_purpose = 'ACCOUNT_RECOVERY')
         OR (NEW."purpose" IN ('EMAIL_CHANGE_CURRENT', 'EMAIL_CHANGE_NEW') AND expected_flow_purpose = 'EMAIL_CHANGE')
         OR (NEW."purpose" = 'WEBAUTHN_REGISTRATION' AND expected_flow_purpose IN ('MFA_ENROLLMENT', 'PLATFORM_BOOTSTRAP'))
         OR (NEW."purpose" = 'WEBAUTHN_AUTHENTICATION' AND expected_flow_purpose IN ('LOGIN', 'STEP_UP', 'ACCOUNT_RECOVERY', 'PLATFORM_BOOTSTRAP'))
         OR (NEW."purpose" = 'PLATFORM_BOOTSTRAP' AND expected_flow_purpose = 'PLATFORM_BOOTSTRAP')
       ) THEN
        RAISE EXCEPTION 'authentication challenge scope does not match its flow'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER "authentication_challenges_enforce_flow_scope"
    ON "authentication_challenges";

CREATE TRIGGER "authentication_challenges_enforce_flow_scope"
BEFORE INSERT OR UPDATE OF "flow_id", "user_id", "school_id", "purpose", "expires_at"
ON "authentication_challenges"
FOR EACH ROW EXECUTE FUNCTION "enforce_challenge_flow_scope"();
