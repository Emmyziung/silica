BEGIN;

ALTER TABLE public.sessions
    DROP CONSTRAINT sessions_role_lifetime,
    ADD CONSTRAINT sessions_role_lifetime CHECK (
        revoked_at IS NOT NULL OR (
            absolute_expires_at <= created_at + CASE role_snapshot
                WHEN 'PLATFORM_ADMIN' THEN INTERVAL '8 hours'
                WHEN 'SCHOOL_ADMIN' THEN INTERVAL '8 hours'
                WHEN 'TEACHER' THEN INTERVAL '12 hours'
                WHEN 'STUDENT' THEN INTERVAL '12 hours'
                WHEN 'GUARDIAN' THEN INTERVAL '12 hours'
            END
            AND idle_expires_at <= last_activity_at + CASE role_snapshot
                WHEN 'PLATFORM_ADMIN' THEN INTERVAL '30 minutes'
                WHEN 'SCHOOL_ADMIN' THEN INTERVAL '30 minutes'
                WHEN 'TEACHER' THEN INTERVAL '60 minutes'
                WHEN 'STUDENT' THEN INTERVAL '60 minutes'
                WHEN 'GUARDIAN' THEN INTERVAL '60 minutes'
            END
        )
    ),
    DROP CONSTRAINT sessions_mfa_assurance,
    ADD CONSTRAINT sessions_mfa_assurance CHECK (
        revoked_at IS NOT NULL OR (
            (role_snapshot = 'PLATFORM_ADMIN' AND mfa_authenticated_at IS NOT NULL AND mfa_method IN ('PASSKEY', 'RECOVERY_CODE'))
            OR (role_snapshot = 'SCHOOL_ADMIN' AND mfa_authenticated_at IS NOT NULL AND mfa_method IS NOT NULL)
            OR (role_snapshot IN ('TEACHER', 'STUDENT', 'GUARDIAN') AND mfa_authenticated_at IS NULL AND mfa_method IS NULL)
        )
    );

COMMIT;
