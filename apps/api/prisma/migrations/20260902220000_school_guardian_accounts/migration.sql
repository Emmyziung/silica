BEGIN;

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'GUARDIAN';

CREATE TABLE public.academic_guardian_links (
    school_id uuid NOT NULL,
    student_id uuid NOT NULL,
    guardian_user_id uuid NOT NULL,
    CONSTRAINT academic_guardian_links_pkey PRIMARY KEY (school_id, student_id),
    CONSTRAINT academic_guardian_link_student_fkey FOREIGN KEY (school_id, student_id)
        REFERENCES public.academic_students (school_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT academic_guardian_link_user_fkey FOREIGN KEY (school_id, guardian_user_id)
        REFERENCES public.users (school_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX academic_guardian_links_school_id_guardian_user_id_idx
    ON public.academic_guardian_links (school_id, guardian_user_id);

ALTER TABLE public.academic_guardian_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_guardian_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.academic_guardian_links TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.academic_guardian_links TO silica_tenant_runtime;

COMMIT;
