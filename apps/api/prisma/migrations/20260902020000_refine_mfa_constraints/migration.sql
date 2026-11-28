-- Factor management can reuse password verification from a session for the
-- documented ten-minute recent-authentication window. Other password-bound
-- flows must still be issued immediately after password verification.
ALTER TABLE "authentication_flows"
    DROP CONSTRAINT "authentication_flows_password_proof",
    ADD CONSTRAINT "authentication_flows_password_proof" CHECK (
        "consumed_at" IS NOT NULL OR (
          (
            "purpose" IN ('LOGIN', 'STEP_UP', 'PLATFORM_BOOTSTRAP')
            AND "password_authenticated_at" IS NOT NULL
            AND "password_authenticated_at" >= "created_at" - INTERVAL '30 seconds'
            AND "password_authenticated_at" <= "created_at" + INTERVAL '30 seconds'
          ) OR (
            "purpose" = 'MFA_ENROLLMENT'
            AND "password_authenticated_at" IS NOT NULL
            AND "password_authenticated_at" >= "created_at" - INTERVAL '10 minutes'
            AND "password_authenticated_at" <= "created_at" + INTERVAL '30 seconds'
          ) OR (
            "purpose" NOT IN ('LOGIN', 'STEP_UP', 'MFA_ENROLLMENT', 'PLATFORM_BOOTSTRAP')
            AND "password_authenticated_at" IS NULL
          )
        )
    );

-- WebAuthn credential IDs are opaque, non-empty byte strings. The protocol
-- does not guarantee an arbitrary sixteen-byte minimum.
ALTER TABLE "passkey_credentials"
    DROP CONSTRAINT "passkey_credentials_material_bounds",
    ADD CONSTRAINT "passkey_credentials_material_bounds" CHECK (
        octet_length("credential_id") BETWEEN 1 AND 1024
        AND octet_length("public_key") BETWEEN 16 AND 4096
    );
