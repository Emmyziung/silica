CREATE TABLE public.school_application_rejections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    reason varchar(1000) NOT NULL CHECK (length(btrim(reason)) > 0),
    token_digest bytea UNIQUE CHECK (octet_length(token_digest) = 32),
    token_expires_at timestamptz(3),
    request_note varchar(1000),
    requested_at timestamptz(3),
    resolved_at timestamptz(3),
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    CHECK ((token_digest IS NULL) = (token_expires_at IS NULL)),
    CHECK ((request_note IS NULL) = (requested_at IS NULL)),
    CHECK (resolved_at IS NULL OR requested_at IS NOT NULL)
);

CREATE INDEX school_application_rejections_school_id_created_at_id_idx
    ON public.school_application_rejections (school_id, created_at, id);

ALTER TABLE public.school_application_rejections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_application_rejections FORCE ROW LEVEL SECURITY;
CREATE POLICY management_school_application_rejections ON public.school_application_rejections
    TO silica_management_runtime USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON public.school_application_rejections TO silica_management_runtime;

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
                   AND school.status IN ('PENDING_EMAIL_VERIFICATION', 'PENDING_PLATFORM_APPROVAL', 'REJECTED'))
           )
    ) THEN
        RAISE EXCEPTION 'the initial administrator must remain in the same school and keep their role during onboarding'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
