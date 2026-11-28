BEGIN;

CREATE TABLE public.academic_students (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    user_id uuid,
    admission_number varchar(64) NOT NULL CHECK (btrim(admission_number) <> ''),
    first_name varchar(100) NOT NULL CHECK (btrim(first_name) <> ''),
    last_name varchar(100) NOT NULL CHECK (btrim(last_name) <> ''),
    FOREIGN KEY (school_id, user_id) REFERENCES public.users (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE UNIQUE INDEX academic_students_school_id_id_key ON public.academic_students (school_id, id);
CREATE UNIQUE INDEX academic_students_school_id_user_id_key ON public.academic_students (school_id, user_id);
CREATE UNIQUE INDEX academic_students_school_id_admission_number_key ON public.academic_students (school_id, admission_number);

CREATE TABLE public.academic_enrollments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    term_id uuid NOT NULL,
    class_id uuid NOT NULL,
    student_id uuid NOT NULL,
    started_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_by_id uuid NOT NULL,
    ended_at timestamptz(3),
    ended_by_id uuid,
    FOREIGN KEY (school_id, term_id) REFERENCES public.academic_terms (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, class_id) REFERENCES public.academic_classes (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, student_id) REFERENCES public.academic_students (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, started_by_id) REFERENCES public.users (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, ended_by_id) REFERENCES public.users (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CHECK ((ended_at IS NULL) = (ended_by_id IS NULL)),
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE UNIQUE INDEX academic_enrollments_school_id_id_key ON public.academic_enrollments (school_id, id);
CREATE INDEX academic_enrollments_school_id_term_id_class_id_idx ON public.academic_enrollments (school_id, term_id, class_id);
CREATE INDEX academic_enrollments_school_id_student_id_term_id_idx ON public.academic_enrollments (school_id, student_id, term_id);
CREATE UNIQUE INDEX academic_enrollments_one_current_per_student
    ON public.academic_enrollments (school_id, term_id, student_id) WHERE ended_at IS NULL;

ALTER TABLE public.academic_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_students FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.academic_students TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());

ALTER TABLE public.academic_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_enrollments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.academic_enrollments TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());

GRANT SELECT, INSERT, UPDATE ON public.academic_students, public.academic_enrollments TO silica_tenant_runtime;

COMMIT;
