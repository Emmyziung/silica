ALTER TABLE public.authentication_flows
    DROP CONSTRAINT authentication_flows_email_change_session,
    DROP CONSTRAINT authentication_flows_session_binding,
    ADD CONSTRAINT authentication_flows_session_binding CHECK (
        CASE purpose
            WHEN 'STEP_UP' THEN session_id IS NOT NULL
            WHEN 'EMAIL_CHANGE' THEN session_id IS NOT NULL OR consumed_at IS NOT NULL
            WHEN 'MFA_ENROLLMENT' THEN true
            ELSE session_id IS NULL
        END
    );
