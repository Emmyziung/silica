BEGIN;

CREATE TABLE public.academic_assessment_schemes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
    published_at timestamptz(3),
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX academic_assessment_schemes_school_id_id_key ON public.academic_assessment_schemes (school_id, id);

CREATE TABLE public.academic_grading_schemes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    name varchar(100) NOT NULL CHECK (btrim(name) <> ''),
    definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
    published_at timestamptz(3),
    created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX academic_grading_schemes_school_id_id_key ON public.academic_grading_schemes (school_id, id);

CREATE FUNCTION public.prevent_published_academic_scheme_changes() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    IF OLD.published_at IS NOT NULL THEN
        RAISE EXCEPTION 'Published academic schemes are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER academic_assessment_scheme_immutable BEFORE UPDATE ON public.academic_assessment_schemes
    FOR EACH ROW EXECUTE FUNCTION public.prevent_published_academic_scheme_changes();
CREATE TRIGGER academic_grading_scheme_immutable BEFORE UPDATE ON public.academic_grading_schemes
    FOR EACH ROW EXECUTE FUNCTION public.prevent_published_academic_scheme_changes();

CREATE TABLE public.academic_term_grading (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools (id) ON UPDATE CASCADE ON DELETE RESTRICT,
    term_id uuid NOT NULL,
    class_id uuid,
    subject_id uuid,
    assessment_scheme_id uuid,
    grading_scheme_id uuid,
    FOREIGN KEY (school_id, term_id) REFERENCES public.academic_terms (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, class_id) REFERENCES public.academic_classes (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, subject_id) REFERENCES public.academic_subjects (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT academic_term_grading_assessment_fkey FOREIGN KEY (school_id, assessment_scheme_id)
        REFERENCES public.academic_assessment_schemes (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    FOREIGN KEY (school_id, grading_scheme_id) REFERENCES public.academic_grading_schemes (school_id, id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT academic_term_grading_offering_fkey FOREIGN KEY (school_id, term_id, class_id, subject_id)
        REFERENCES public.academic_subject_offerings (school_id, term_id, class_id, subject_id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CHECK (assessment_scheme_id IS NOT NULL OR grading_scheme_id IS NOT NULL),
    CHECK (class_id IS NOT NULL OR subject_id IS NOT NULL OR (assessment_scheme_id IS NOT NULL AND grading_scheme_id IS NOT NULL))
);

-- NULL identifies the school default or a rule scoped to just one catalog entry.
CREATE UNIQUE INDEX academic_term_grading_scope_key ON public.academic_term_grading
    (school_id, term_id, class_id, subject_id) NULLS NOT DISTINCT;

DO $$
DECLARE academic_table text;
BEGIN
    FOREACH academic_table IN ARRAY ARRAY['academic_assessment_schemes', 'academic_grading_schemes', 'academic_term_grading']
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

GRANT SELECT, INSERT, UPDATE ON public.academic_assessment_schemes, public.academic_grading_schemes TO silica_tenant_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.academic_term_grading TO silica_tenant_runtime;

COMMIT;
