BEGIN;

CREATE UNIQUE INDEX users_school_id_id_key ON public.users (school_id, id);

CREATE TABLE public.academic_staff (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    user_id uuid NOT NULL,
    display_name varchar(100) NOT NULL CHECK (btrim(display_name) <> ''),
    FOREIGN KEY (school_id, user_id) REFERENCES public.users (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE UNIQUE INDEX academic_staff_school_id_id_key ON public.academic_staff (school_id, id);
CREATE UNIQUE INDEX academic_staff_school_id_user_id_key ON public.academic_staff (school_id, user_id);

CREATE TABLE public.academic_subject_offerings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    term_id uuid NOT NULL,
    class_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    FOREIGN KEY (school_id, term_id) REFERENCES public.academic_terms (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, class_id) REFERENCES public.academic_classes (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, subject_id) REFERENCES public.academic_subjects (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE UNIQUE INDEX academic_offerings_class_subject_key
    ON public.academic_subject_offerings (school_id, term_id, class_id, subject_id);
CREATE UNIQUE INDEX academic_offerings_scope_id_key
    ON public.academic_subject_offerings (school_id, term_id, class_id, id);

CREATE TABLE public.academic_teaching_assignments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    term_id uuid NOT NULL,
    class_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    subject_offering_id uuid,
    started_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_by_id uuid NOT NULL,
    ended_at timestamptz(3),
    ended_by_id uuid,
    FOREIGN KEY (school_id, term_id) REFERENCES public.academic_terms (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, class_id) REFERENCES public.academic_classes (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, staff_id) REFERENCES public.academic_staff (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT academic_assignment_offering_fkey FOREIGN KEY (school_id, term_id, class_id, subject_offering_id)
        REFERENCES public.academic_subject_offerings (school_id, term_id, class_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, started_by_id) REFERENCES public.users (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, ended_by_id) REFERENCES public.users (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CHECK ((ended_at IS NULL) = (ended_by_id IS NULL)),
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE UNIQUE INDEX academic_teaching_assignments_school_id_id_key ON public.academic_teaching_assignments (school_id, id);
CREATE INDEX academic_assignments_term_class_idx ON public.academic_teaching_assignments (school_id, term_id, class_id);
CREATE UNIQUE INDEX academic_assignments_one_class_teacher
    ON public.academic_teaching_assignments (school_id, term_id, class_id)
    WHERE subject_offering_id IS NULL AND ended_at IS NULL;
CREATE UNIQUE INDEX academic_assignments_one_subject_teacher
    ON public.academic_teaching_assignments (school_id, subject_offering_id)
    WHERE subject_offering_id IS NOT NULL AND ended_at IS NULL;

DO $$
DECLARE academic_table text;
BEGIN
    FOREACH academic_table IN ARRAY ARRAY['academic_staff', 'academic_subject_offerings', 'academic_teaching_assignments']
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', academic_table);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', academic_table);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON public.%I TO silica_tenant_runtime USING (school_id = public.current_silica_tenant_id()) WITH CHECK (school_id = public.current_silica_tenant_id())',
            academic_table
        );
    END LOOP;
END;
$$;

GRANT SELECT, INSERT, UPDATE ON public.academic_staff, public.academic_teaching_assignments TO silica_tenant_runtime;
GRANT SELECT, INSERT ON public.academic_subject_offerings TO silica_tenant_runtime;

COMMIT;
