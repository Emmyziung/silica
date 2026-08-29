-- Bind each school to the administrator created by its registration flow.
ALTER TABLE "schools"
    ADD COLUMN "initial_administrator_id" UUID;

WITH first_school_administrator AS (
    SELECT DISTINCT ON ("school_id")
        "school_id",
        "id"
    FROM "users"
    WHERE "school_id" IS NOT NULL
      AND "role" = 'SCHOOL_ADMIN'
    ORDER BY "school_id", "created_at", "id"
)
UPDATE "schools" AS school
   SET "initial_administrator_id" = administrator."id"
  FROM first_school_administrator AS administrator
 WHERE administrator."school_id" = school."id";

CREATE UNIQUE INDEX "schools_initial_administrator_id_key"
    ON "schools"("initial_administrator_id");

ALTER TABLE "schools"
    ADD CONSTRAINT "schools_initial_administrator_id_fkey"
    FOREIGN KEY ("initial_administrator_id")
    REFERENCES "users"("id")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;

CREATE FUNCTION "enforce_school_initial_administrator_scope"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    administrator_school_id uuid;
    administrator_role public."user_role";
BEGIN
    IF NEW."initial_administrator_id" IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT "school_id", "role"
      INTO administrator_school_id, administrator_role
      FROM public."users"
     WHERE "id" = NEW."initial_administrator_id";

    IF NOT FOUND
       OR administrator_school_id IS DISTINCT FROM NEW."id"
       OR administrator_role IS DISTINCT FROM 'SCHOOL_ADMIN'::public."user_role" THEN
        RAISE EXCEPTION 'initial administrator must be a school administrator in the same school'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE FUNCTION "prevent_initial_administrator_scope_change"()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF (
        NEW."school_id" IS DISTINCT FROM OLD."school_id"
        OR NEW."role" IS DISTINCT FROM OLD."role"
    ) AND EXISTS (
        SELECT 1
          FROM public."schools"
         WHERE "initial_administrator_id" = OLD."id"
           AND (
               NEW."school_id" IS DISTINCT FROM "id"
               OR NEW."role" IS DISTINCT FROM 'SCHOOL_ADMIN'::public."user_role"
           )
    ) THEN
        RAISE EXCEPTION 'the initial administrator must remain a school administrator in the same school'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "schools_enforce_initial_administrator_scope"
BEFORE INSERT OR UPDATE OF "initial_administrator_id", "id" ON "schools"
FOR EACH ROW EXECUTE FUNCTION "enforce_school_initial_administrator_scope"();

CREATE TRIGGER "users_preserve_initial_administrator_scope"
BEFORE UPDATE OF "school_id", "role" ON "users"
FOR EACH ROW EXECUTE FUNCTION "prevent_initial_administrator_scope_change"();

-- Template models can contain link secrets, so protect the entire model with
-- versioned AES-256-GCM before it reaches PostgreSQL.
ALTER TABLE "email_outbox_messages"
    ADD COLUMN "encrypted_template_model" BYTEA,
    ADD COLUMN "encryption_nonce" BYTEA,
    ADD COLUMN "encryption_tag" BYTEA,
    ADD COLUMN "encryption_key_version" VARCHAR(16),
    ADD COLUMN "processing_started_at" TIMESTAMPTZ(3);

-- Authentication email delivery was not exposed before this migration. Any
-- development-era plaintext rows are deliberately made unsendable instead of
-- pretending that their payloads were encrypted with an application key.
UPDATE "email_outbox_messages"
   SET "encrypted_template_model" = uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()),
       "encryption_nonce" = substring(uuid_send(gen_random_uuid()) FROM 1 FOR 12),
       "encryption_tag" = uuid_send(gen_random_uuid()),
       "encryption_key_version" = 'legacy-retired',
       "status" = 'DEAD_LETTER',
       "attempt_count" = LEAST("attempt_count", 10),
       "processing_started_at" = NULL,
       "sent_at" = NULL,
       "last_error_code" = 'LEGACY_PLAINTEXT_RETIRED',
       "updated_at" = CURRENT_TIMESTAMP;

ALTER TABLE "email_outbox_messages"
    DROP CONSTRAINT "email_outbox_template_model_object",
    DROP CONSTRAINT "email_outbox_attempts_nonnegative",
    DROP COLUMN "template_model",
    ALTER COLUMN "encrypted_template_model" SET NOT NULL,
    ALTER COLUMN "encryption_nonce" SET NOT NULL,
    ALTER COLUMN "encryption_tag" SET NOT NULL,
    ALTER COLUMN "encryption_key_version" SET NOT NULL,
    ADD CONSTRAINT "email_outbox_encrypted_model_size" CHECK (
        octet_length("encrypted_template_model") BETWEEN 1 AND 131072
    ),
    ADD CONSTRAINT "email_outbox_encryption_material" CHECK (
        octet_length("encryption_nonce") = 12
        AND octet_length("encryption_tag") = 16
        AND "encryption_key_version" ~ '^[a-z0-9][a-z0-9._-]{0,15}$'
    ),
    ADD CONSTRAINT "email_outbox_attempts" CHECK (
        "attempt_count" BETWEEN 0 AND 10
    ),
    ADD CONSTRAINT "email_outbox_processing_order" CHECK (
        "processing_started_at" IS NULL
        OR "processing_started_at" >= "created_at"
    ),
    ADD CONSTRAINT "email_outbox_state_consistency" CHECK (
        (("status" = 'PROCESSING') = ("processing_started_at" IS NOT NULL))
        AND (
            "status" <> 'SENT'
            OR ("sent_at" IS NOT NULL AND "provider_message_id" IS NOT NULL)
        )
        AND ("sent_at" IS NULL OR "status" = 'SENT')
    );
