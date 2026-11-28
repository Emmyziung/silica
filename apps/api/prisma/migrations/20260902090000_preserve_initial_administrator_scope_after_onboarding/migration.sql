-- The initial administrator remains the record of who completed onboarding.
-- Once onboarding completes, normal role changes may demote that account.
CREATE OR REPLACE FUNCTION public.prevent_initial_administrator_scope_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM public.schools AS school
         WHERE school.initial_administrator_id = OLD.id
           AND (
               NEW.school_id IS DISTINCT FROM school.id
               OR (NEW.role IS DISTINCT FROM 'SCHOOL_ADMIN'::public.user_role
                   AND school.status IN ('PENDING_EMAIL_VERIFICATION', 'PENDING_PLATFORM_APPROVAL'))
           )
    ) THEN
        RAISE EXCEPTION 'the initial administrator must remain in the same school and keep their role during onboarding'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;
