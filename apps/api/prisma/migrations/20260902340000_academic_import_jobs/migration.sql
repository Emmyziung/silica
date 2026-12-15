BEGIN;

CREATE TYPE public.academic_import_kind AS ENUM ('MARKS', 'STUDENTS');
CREATE TYPE public.academic_import_status AS ENUM ('STAGING', 'QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED');
CREATE TYPE public.academic_import_row_status AS ENUM ('PENDING', 'SAVED', 'REJECTED', 'CANCELLED');

CREATE TABLE public.academic_import_jobs (
    school_id UUID NOT NULL,
    id UUID NOT NULL,
    requested_by_id UUID NOT NULL,
    kind public.academic_import_kind NOT NULL,
    term_id UUID NOT NULL,
    offering_id UUID,
    status public.academic_import_status NOT NULL DEFAULT 'STAGING',
    expected_rows INTEGER NOT NULL CHECK (expected_rows BETWEEN 1 AND 5000),
    staged_rows INTEGER NOT NULL DEFAULT 0,
    saved_rows INTEGER NOT NULL DEFAULT 0,
    rejected_rows INTEGER NOT NULL DEFAULT 0,
    error_code VARCHAR(80),
    expires_at TIMESTAMPTZ(3),
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT academic_import_jobs_pkey PRIMARY KEY (school_id, id),
    CONSTRAINT academic_import_jobs_actor_fkey FOREIGN KEY (school_id, requested_by_id)
        REFERENCES public.users (school_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT academic_import_jobs_term_fkey FOREIGN KEY (school_id, term_id)
        REFERENCES public.academic_terms (school_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK ((kind = 'MARKS') = (offering_id IS NOT NULL)),
    CHECK (staged_rows BETWEEN 0 AND expected_rows AND saved_rows >= 0 AND rejected_rows >= 0 AND saved_rows + rejected_rows <= staged_rows)
);
CREATE INDEX academic_import_jobs_status_updated_at_idx ON public.academic_import_jobs (status, updated_at);
CREATE INDEX academic_import_jobs_expires_at_idx ON public.academic_import_jobs (expires_at);
CREATE INDEX academic_import_jobs_school_id_requested_by_id_created_at_idx ON public.academic_import_jobs (school_id, requested_by_id, created_at);

CREATE TABLE public.academic_import_rows (
    school_id UUID NOT NULL,
    job_id UUID NOT NULL,
    number INTEGER NOT NULL CHECK (number >= 2),
    status public.academic_import_row_status NOT NULL DEFAULT 'PENDING',
    target_key VARCHAR(70),
    input JSONB,
    error_code VARCHAR(80),
    error_message VARCHAR(400),
    CONSTRAINT academic_import_rows_pkey PRIMARY KEY (school_id, job_id, number),
    CONSTRAINT academic_import_rows_job_fkey FOREIGN KEY (school_id, job_id)
        REFERENCES public.academic_import_jobs (school_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
    CHECK ((status = 'PENDING') = (input IS NOT NULL))
);
CREATE UNIQUE INDEX academic_import_rows_school_id_job_id_target_key_key ON public.academic_import_rows (school_id, job_id, target_key);
CREATE INDEX academic_import_rows_school_id_job_id_status_number_idx ON public.academic_import_rows (school_id, job_id, status, number);

ALTER TABLE public.academic_import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_import_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.academic_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_import_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_access ON public.academic_import_jobs TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id()) WITH CHECK (school_id = public.current_silica_tenant_id());
CREATE POLICY tenant_access ON public.academic_import_rows TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id()) WITH CHECK (school_id = public.current_silica_tenant_id());
CREATE POLICY worker_queue ON public.academic_import_jobs FOR SELECT TO silica_management_runtime USING (true);
GRANT SELECT, INSERT, UPDATE ON public.academic_import_jobs, public.academic_import_rows TO silica_tenant_runtime;
GRANT SELECT (school_id, id, status, expires_at, updated_at) ON public.academic_import_jobs TO silica_management_runtime;

COMMIT;
