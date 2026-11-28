-- Qualify session fields so PL/pgSQL can resolve the bound session lookup.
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
       OR NEW.purpose NOT IN ('STEP_UP', 'MFA_ENROLLMENT') THEN
        RAISE EXCEPTION 'authentication flow session scope is invalid'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;
