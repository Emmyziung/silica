BEGIN;

CREATE TABLE public.academic_classes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    archived_at timestamptz(3)
);

CREATE UNIQUE INDEX academic_classes_school_id_id_key ON public.academic_classes (school_id, id);
CREATE UNIQUE INDEX academic_classes_school_id_name_key ON public.academic_classes (school_id, name);

CREATE TABLE public.academic_subjects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    archived_at timestamptz(3)
);

CREATE UNIQUE INDEX academic_subjects_school_id_id_key ON public.academic_subjects (school_id, id);
CREATE UNIQUE INDEX academic_subjects_school_id_name_key ON public.academic_subjects (school_id, name);

ALTER TABLE public.academic_classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_classes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.academic_classes TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());

ALTER TABLE public.academic_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_subjects FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.academic_subjects TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());

GRANT SELECT, INSERT, UPDATE ON public.academic_classes, public.academic_subjects TO silica_tenant_runtime;

COMMIT;
