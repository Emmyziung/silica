BEGIN;

CREATE TYPE public.academic_term_status AS ENUM ('DRAFT', 'ACTIVE', 'CLOSED');

CREATE TABLE public.academic_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    CHECK (starts_on <= ends_on)
);

CREATE UNIQUE INDEX academic_sessions_school_id_id_key ON public.academic_sessions (school_id, id);
CREATE UNIQUE INDEX academic_sessions_school_id_name_key ON public.academic_sessions (school_id, name);

CREATE TABLE public.academic_terms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    academic_session_id uuid NOT NULL,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    status public.academic_term_status NOT NULL DEFAULT 'DRAFT',
    FOREIGN KEY (school_id, academic_session_id) REFERENCES public.academic_sessions (school_id, id)
        ON UPDATE CASCADE ON DELETE RESTRICT,
    CHECK (starts_on <= ends_on)
);

CREATE UNIQUE INDEX academic_terms_school_id_id_key ON public.academic_terms (school_id, id);
CREATE UNIQUE INDEX academic_terms_school_id_academic_session_id_name_key
    ON public.academic_terms (school_id, academic_session_id, name);
CREATE UNIQUE INDEX academic_terms_one_active_per_school
    ON public.academic_terms (school_id) WHERE status = 'ACTIVE';

ALTER TABLE public.academic_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.academic_sessions TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());

ALTER TABLE public.academic_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_terms FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.academic_terms TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());

GRANT SELECT, INSERT, UPDATE ON public.academic_sessions, public.academic_terms TO silica_tenant_runtime;

COMMIT;
