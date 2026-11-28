ALTER TABLE "authentication_flows"
    ADD COLUMN "requires_fresh_login" BOOLEAN NOT NULL DEFAULT false,
    ADD CONSTRAINT "authentication_flows_operator_enrollment_only"
        CHECK (NOT "requires_fresh_login" OR (
            "purpose" = 'PLATFORM_BOOTSTRAP' AND "school_id" IS NULL AND "session_id" IS NULL
        ));
