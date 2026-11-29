BEGIN;

-- CreateEnum
CREATE TYPE "academic_result_status" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'PUBLISHED');

-- AlterTable
ALTER TABLE "academic_terms" ADD COLUMN     "result_corrections_close_at" TIMESTAMPTZ(3),
ADD COLUMN     "teacher_entry_closes_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "academic_results" ADD COLUMN     "class_review_required" BOOLEAN,
ADD COLUMN     "class_signed_off_at" TIMESTAMPTZ(3),
ADD COLUMN     "status" "academic_result_status" NOT NULL DEFAULT 'DRAFT';

-- CreateTable
CREATE TABLE "academic_review_policies" (
    "school_id" UUID NOT NULL,
    "class_review_required" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "academic_review_policies_pkey" PRIMARY KEY ("school_id")
);

-- CreateTable
CREATE TABLE "academic_result_corrections" (
    "school_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "offering_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "academic_result_corrections_pkey" PRIMARY KEY ("school_id","offering_id","enrollment_id")
);

-- CreateTable
CREATE TABLE "academic_result_publications" (
    "school_id" UUID NOT NULL,
    "result_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "result_revision" INTEGER NOT NULL,
    "scores" JSONB NOT NULL,
    "total_hundredths" INTEGER NOT NULL,
    "grade" VARCHAR(32) NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "academic_result_publications_pkey" PRIMARY KEY ("school_id","result_id","version")
);

-- CreateIndex
CREATE INDEX "academic_result_corrections_school_id_term_id_closed_at_idx" ON "academic_result_corrections"("school_id", "term_id", "closed_at");

-- CreateIndex
CREATE UNIQUE INDEX "academic_result_publications_school_id_result_id_result_rev_key" ON "academic_result_publications"("school_id", "result_id", "result_revision");

-- CreateIndex
CREATE INDEX "academic_results_school_id_term_id_status_id_idx" ON "academic_results"("school_id", "term_id", "status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_results_school_id_id_key" ON "academic_results"("school_id", "id");

-- AddForeignKey
ALTER TABLE "academic_review_policies" ADD CONSTRAINT "academic_review_policies_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_result_corrections" ADD CONSTRAINT "academic_correction_offering_fkey" FOREIGN KEY ("school_id", "term_id", "class_id", "offering_id") REFERENCES "academic_subject_offerings"("school_id", "term_id", "class_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_result_corrections" ADD CONSTRAINT "academic_correction_enrollment_fkey" FOREIGN KEY ("school_id", "term_id", "class_id", "student_id", "enrollment_id") REFERENCES "academic_enrollments"("school_id", "term_id", "class_id", "student_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_result_publications" ADD CONSTRAINT "academic_result_publications_school_id_result_id_fkey" FOREIGN KEY ("school_id", "result_id") REFERENCES "academic_results"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public.academic_results ADD CONSTRAINT academic_result_review_state_check CHECK (
    (status = 'DRAFT' AND class_review_required IS NULL AND class_signed_off_at IS NULL)
    OR (
        status <> 'DRAFT' AND class_review_required IS NOT NULL AND total_hundredths IS NOT NULL
        AND (class_signed_off_at IS NULL OR class_review_required)
        AND (status = 'SUBMITTED' OR NOT class_review_required OR class_signed_off_at IS NOT NULL)
    )
);
ALTER TABLE public.academic_result_corrections ADD CONSTRAINT academic_result_correction_details_check
    CHECK (length(btrim(reason)) > 0 AND (closed_at IS NULL OR closed_at >= opened_at));
ALTER TABLE public.academic_result_publications ADD CONSTRAINT academic_result_publication_values_check
    CHECK (version > 0 AND result_revision > 0 AND total_hundredths BETWEEN 0 AND 10000
        AND jsonb_typeof(scores) = 'array' AND jsonb_array_length(scores) BETWEEN 1 AND 100);

DO $$
DECLARE academic_table text;
BEGIN
    FOREACH academic_table IN ARRAY ARRAY['academic_review_policies', 'academic_result_corrections', 'academic_result_publications']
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

GRANT SELECT, INSERT, UPDATE (class_review_required) ON public.academic_review_policies TO silica_tenant_runtime;
GRANT SELECT, INSERT, UPDATE (reason, opened_at, closed_at) ON public.academic_result_corrections TO silica_tenant_runtime;
GRANT SELECT, INSERT ON public.academic_result_publications TO silica_tenant_runtime;
GRANT UPDATE (status, class_review_required, class_signed_off_at) ON public.academic_results TO silica_tenant_runtime;

CREATE FUNCTION public.check_academic_result_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status = 'DRAFT' THEN RETURN NEW; END IF;
    ELSIF NEW.revision = OLD.revision + 1 THEN
        IF OLD.status <> 'DRAFT' AND NEW.status <> 'DRAFT'
            AND NEW.class_review_required IS DISTINCT FROM OLD.class_review_required THEN
            RAISE EXCEPTION 'An active review keeps its configured workflow' USING ERRCODE = '23514';
        END IF;
        IF NEW.status = 'PUBLISHED' AND NOT EXISTS (
            SELECT 1 FROM public.academic_result_publications p
            WHERE p.school_id = NEW.school_id AND p.result_id = NEW.id AND p.result_revision = NEW.revision
              AND ROW(p.scores, p.total_hundredths, p.grade, p.passed) =
                  ROW(NEW.scores, NEW.total_hundredths, NEW.grade, NEW.passed)
        ) THEN
            RAISE EXCEPTION 'Publishing requires a matching result version' USING ERRCODE = '23514';
        END IF;
        IF OLD.status <> 'DRAFT' AND NEW.status = 'DRAFT' AND NOT EXISTS (
            SELECT 1 FROM public.academic_result_corrections c
            WHERE c.school_id = NEW.school_id AND c.offering_id = NEW.offering_id
              AND c.enrollment_id = NEW.enrollment_id AND c.closed_at IS NULL
        ) THEN
            RAISE EXCEPTION 'Returning to draft requires an open correction' USING ERRCODE = '23514';
        END IF;
        IF (OLD.status = 'DRAFT' AND NEW.status IN ('DRAFT', 'SUBMITTED'))
            OR (OLD.status IN ('SUBMITTED', 'APPROVED') AND NEW.status = 'SUBMITTED' AND NEW.class_signed_off_at IS NULL) THEN
            RETURN NEW;
        END IF;
        IF ROW(NEW.scores, NEW.total_hundredths, NEW.grade, NEW.passed)
            IS NOT DISTINCT FROM ROW(OLD.scores, OLD.total_hundredths, OLD.grade, OLD.passed)
            AND (
                (OLD.status <> 'DRAFT' AND NEW.status = 'DRAFT')
                OR (OLD.status = 'SUBMITTED' AND NEW.status IN ('SUBMITTED', 'APPROVED'))
                OR (OLD.status = 'APPROVED' AND NEW.status = 'PUBLISHED')
            ) THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'Invalid academic result transition' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER academic_result_transition BEFORE INSERT OR UPDATE ON public.academic_results
    FOR EACH ROW EXECUTE FUNCTION public.check_academic_result_transition();

COMMIT;
