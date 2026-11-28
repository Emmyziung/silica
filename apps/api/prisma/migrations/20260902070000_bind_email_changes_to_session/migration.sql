UPDATE public.authentication_challenges AS challenge
   SET consumed_at = GREATEST(challenge.created_at, CURRENT_TIMESTAMP)
  FROM public.authentication_flows AS flow
 WHERE challenge.flow_id = flow.id AND flow.purpose = 'EMAIL_CHANGE'
   AND flow.session_id IS NULL AND challenge.consumed_at IS NULL;

UPDATE public.authentication_flows
   SET consumed_at = GREATEST(created_at, CURRENT_TIMESTAMP)
 WHERE purpose = 'EMAIL_CHANGE' AND session_id IS NULL AND consumed_at IS NULL;

ALTER TABLE public.authentication_flows
    ADD CONSTRAINT authentication_flows_email_change_session CHECK (
        purpose <> 'EMAIL_CHANGE' OR session_id IS NOT NULL OR consumed_at IS NOT NULL
    ),
    DROP CONSTRAINT authentication_flows_password_proof,
    ADD CONSTRAINT authentication_flows_password_proof CHECK (
        consumed_at IS NOT NULL OR (
            CASE
                WHEN purpose IN ('LOGIN', 'STEP_UP', 'PLATFORM_BOOTSTRAP', 'EMAIL_CHANGE') THEN
                    password_authenticated_at IS NOT NULL
                    AND password_authenticated_at BETWEEN created_at - INTERVAL '30 seconds'
                                                      AND created_at + INTERVAL '30 seconds'
                WHEN purpose = 'MFA_ENROLLMENT' THEN
                    password_authenticated_at IS NOT NULL
                    AND password_authenticated_at BETWEEN created_at - INTERVAL '10 minutes'
                                                      AND created_at + INTERVAL '30 seconds'
                ELSE password_authenticated_at IS NULL
            END
        )
    );

CREATE OR REPLACE FUNCTION public.enforce_authentication_flow_session_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    bound_session record;
BEGIN
    IF NEW.session_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT session.user_id, session.school_id, session.revoked_at,
           session.idle_expires_at, session.absolute_expires_at
      INTO bound_session
      FROM public.sessions AS session
     WHERE session.id = NEW.session_id;

    IF NOT FOUND
       OR NEW.user_id IS DISTINCT FROM bound_session.user_id
       OR NEW.school_id IS DISTINCT FROM bound_session.school_id
       OR bound_session.revoked_at IS NOT NULL
       OR bound_session.idle_expires_at <= NEW.created_at
       OR bound_session.absolute_expires_at <= NEW.created_at
       OR NEW.purpose NOT IN ('STEP_UP', 'MFA_ENROLLMENT', 'EMAIL_CHANGE') THEN
        RAISE EXCEPTION 'authentication flow session scope is invalid'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;
