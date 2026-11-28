BEGIN;

-- CreateTable
CREATE TABLE "academic_credit_grants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "payment_reference" VARCHAR(128) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academic_credit_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_credit_activations" (
    "school_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "used_at" TIMESTAMPTZ(3),

    CONSTRAINT "academic_credit_activations_pkey" PRIMARY KEY ("school_id","term_id","student_id")
);

-- CreateTable
CREATE TABLE "academic_offering_grading" (
    "offering_id" UUID NOT NULL,
    "school_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "assessment_scheme_id" UUID NOT NULL,
    "grading_scheme_id" UUID NOT NULL,
    "assessment_source" VARCHAR(16) NOT NULL,
    "grading_source" VARCHAR(16) NOT NULL,

    CONSTRAINT "academic_offering_grading_pkey" PRIMARY KEY ("offering_id")
);

-- CreateTable
CREATE TABLE "academic_results" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "school_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "scores" JSONB NOT NULL,
    "total_hundredths" INTEGER,
    "grade" VARCHAR(32),
    "passed" BOOLEAN,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "academic_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "academic_credit_grants_payment_reference_key" ON "academic_credit_grants"("payment_reference");

-- CreateIndex
CREATE INDEX "academic_credit_grants_school_id_term_id_idx" ON "academic_credit_grants"("school_id", "term_id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_pinned_grading_scope_key" ON "academic_offering_grading"("school_id", "term_id", "class_id", "offering_id");

-- CreateIndex
CREATE INDEX "academic_results_school_id_enrollment_id_idx" ON "academic_results"("school_id", "enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_results_school_id_offering_id_enrollment_id_key" ON "academic_results"("school_id", "offering_id", "enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_enrollment_result_scope_key" ON "academic_enrollments"("school_id", "term_id", "class_id", "student_id", "id");

-- AddForeignKey
ALTER TABLE "academic_credit_grants" ADD CONSTRAINT "academic_credit_grants_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_credit_grants" ADD CONSTRAINT "academic_credit_grants_school_id_term_id_fkey" FOREIGN KEY ("school_id", "term_id") REFERENCES "academic_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_credit_activations" ADD CONSTRAINT "academic_credit_activations_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_credit_activations" ADD CONSTRAINT "academic_credit_activations_school_id_term_id_fkey" FOREIGN KEY ("school_id", "term_id") REFERENCES "academic_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_credit_activations" ADD CONSTRAINT "academic_credit_activations_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "academic_students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_offering_grading" ADD CONSTRAINT "academic_pinned_grading_offering_fkey" FOREIGN KEY ("school_id", "term_id", "class_id", "offering_id") REFERENCES "academic_subject_offerings"("school_id", "term_id", "class_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_offering_grading" ADD CONSTRAINT "academic_pinned_grading_assessment_fkey" FOREIGN KEY ("school_id", "assessment_scheme_id") REFERENCES "academic_assessment_schemes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_offering_grading" ADD CONSTRAINT "academic_pinned_grading_scheme_fkey" FOREIGN KEY ("school_id", "grading_scheme_id") REFERENCES "academic_grading_schemes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_results" ADD CONSTRAINT "academic_result_rules_fkey" FOREIGN KEY ("school_id", "term_id", "class_id", "offering_id") REFERENCES "academic_offering_grading"("school_id", "term_id", "class_id", "offering_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_results" ADD CONSTRAINT "academic_result_enrollment_fkey" FOREIGN KEY ("school_id", "term_id", "class_id", "student_id", "enrollment_id") REFERENCES "academic_enrollments"("school_id", "term_id", "class_id", "student_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_results" ADD CONSTRAINT "academic_result_credit_fkey" FOREIGN KEY ("school_id", "term_id", "student_id") REFERENCES "academic_credit_activations"("school_id", "term_id", "student_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public.academic_credit_grants ADD CONSTRAINT academic_credit_grant_quantity_check CHECK (quantity > 0);
ALTER TABLE public.academic_credit_activations ADD CONSTRAINT academic_credit_use_time_check CHECK (used_at IS NULL OR used_at >= created_at);
ALTER TABLE public.academic_results ADD CONSTRAINT academic_result_values_check CHECK (
    jsonb_typeof(scores) = 'array' AND jsonb_array_length(scores) <= 100 AND revision > 0
    AND (total_hundredths IS NULL OR total_hundredths BETWEEN 0 AND 10000)
    AND (total_hundredths IS NULL) = (grade IS NULL) AND (grade IS NULL) = (passed IS NULL)
);

DO $$
DECLARE academic_table text;
BEGIN
    FOREACH academic_table IN ARRAY ARRAY['academic_credit_grants', 'academic_credit_activations', 'academic_offering_grading', 'academic_results']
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

GRANT EXECUTE ON FUNCTION public.current_silica_tenant_id() TO silica_management_runtime;
CREATE POLICY platform_credit_term_lookup ON public.academic_terms FOR SELECT TO silica_management_runtime
    USING (school_id = public.current_silica_tenant_id());
CREATE POLICY platform_credit_recording ON public.academic_credit_grants TO silica_management_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());
CREATE POLICY release_unused_academic_credit ON public.academic_credit_activations AS RESTRICTIVE FOR DELETE TO silica_tenant_runtime
    USING (used_at IS NULL);

GRANT SELECT (id, school_id) ON public.academic_terms TO silica_management_runtime;
GRANT SELECT, INSERT ON public.academic_credit_grants TO silica_management_runtime;
GRANT SELECT (school_id, term_id, quantity) ON public.academic_credit_grants TO silica_tenant_runtime;
GRANT SELECT, INSERT, DELETE, UPDATE (used_at) ON public.academic_credit_activations TO silica_tenant_runtime;
GRANT SELECT, INSERT ON public.academic_offering_grading TO silica_tenant_runtime;
GRANT SELECT, INSERT, UPDATE (scores, total_hundredths, grade, passed, revision, updated_at) ON public.academic_results TO silica_tenant_runtime;

CREATE FUNCTION public.check_academic_credit_activation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at THEN
            RAISE EXCEPTION 'A used academic credit is final' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('silica:academic-credit:' || NEW.school_id::text || ':' || NEW.term_id::text, 0));
    IF (SELECT count(*) FROM public.academic_credit_activations WHERE school_id = NEW.school_id AND term_id = NEW.term_id)
        >= (SELECT coalesce(sum(quantity), 0) FROM public.academic_credit_grants WHERE school_id = NEW.school_id AND term_id = NEW.term_id) THEN
        RAISE EXCEPTION 'No academic credit is available' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER academic_credit_activation_integrity BEFORE INSERT OR UPDATE ON public.academic_credit_activations
    FOR EACH ROW EXECUTE FUNCTION public.check_academic_credit_activation();

COMMIT;

