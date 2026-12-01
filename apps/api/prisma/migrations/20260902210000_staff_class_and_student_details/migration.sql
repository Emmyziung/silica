BEGIN;

ALTER TABLE public.academic_classes ADD COLUMN parallel_group varchar(100);
ALTER TABLE public.academic_students ADD COLUMN middle_name varchar(100), ADD COLUMN parent_email varchar(320);
ALTER TABLE public.academic_subject_offerings ADD COLUMN optional boolean NOT NULL DEFAULT false;

CREATE TABLE public.academic_offering_exclusions (
    school_id uuid NOT NULL,
    term_id uuid NOT NULL,
    class_id uuid NOT NULL,
    offering_id uuid NOT NULL,
    student_id uuid NOT NULL,
    enrollment_id uuid NOT NULL,
    CONSTRAINT academic_offering_exclusions_pkey PRIMARY KEY (school_id, offering_id, enrollment_id),
    CONSTRAINT academic_exclusion_offering_fkey FOREIGN KEY (school_id, term_id, class_id, offering_id)
        REFERENCES public.academic_subject_offerings (school_id, term_id, class_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT academic_exclusion_enrollment_fkey FOREIGN KEY (school_id, term_id, class_id, student_id, enrollment_id)
        REFERENCES public.academic_enrollments (school_id, term_id, class_id, student_id, id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX academic_offering_exclusions_school_id_enrollment_id_idx
    ON public.academic_offering_exclusions (school_id, enrollment_id);

ALTER TABLE public.academic_offering_exclusions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_offering_exclusions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.academic_offering_exclusions TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());

GRANT SELECT, INSERT, DELETE ON public.academic_offering_exclusions TO silica_tenant_runtime;
GRANT UPDATE (optional), DELETE ON public.academic_subject_offerings TO silica_tenant_runtime;
GRANT DELETE ON public.academic_classes TO silica_tenant_runtime;

COMMIT;
