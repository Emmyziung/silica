BEGIN;

-- CreateTable
CREATE TABLE "academic_report_card_settings" (
    "school_id" UUID NOT NULL,
    "definition" JSONB NOT NULL,

    CONSTRAINT "academic_report_card_settings_pkey" PRIMARY KEY ("school_id")
);

-- CreateTable
CREATE TABLE "academic_report_card_comments" (
    "school_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "teacher" VARCHAR(500) NOT NULL DEFAULT '',
    "principal" VARCHAR(500) NOT NULL DEFAULT '',

    CONSTRAINT "academic_report_card_comments_pkey" PRIMARY KEY ("school_id","enrollment_id")
);

-- CreateTable
CREATE TABLE "academic_report_cards" (
    "school_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issued_by_id" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "academic_report_cards_pkey" PRIMARY KEY ("school_id","enrollment_id","version")
);

-- CreateTable
CREATE TABLE "academic_report_card_cohorts" (
    "school_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "enrollment_ids" UUID[],

    CONSTRAINT "academic_report_card_cohorts_pkey" PRIMARY KEY ("school_id","term_id","class_id")
);

-- CreateTable
CREATE TABLE "academic_report_card_batches" (
    "school_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "term_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "cards" JSONB NOT NULL,

    CONSTRAINT "academic_report_card_batches_pkey" PRIMARY KEY ("school_id","id")
);

-- CreateIndex
CREATE UNIQUE INDEX "academic_report_card_batches_fingerprint_key" ON "academic_report_card_batches"("school_id", "term_id", "class_id", "fingerprint");

-- AddForeignKey
ALTER TABLE "academic_report_card_settings" ADD CONSTRAINT "academic_report_card_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_report_card_comments" ADD CONSTRAINT "academic_report_card_comments_school_id_enrollment_id_fkey" FOREIGN KEY ("school_id", "enrollment_id") REFERENCES "academic_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_report_cards" ADD CONSTRAINT "academic_report_cards_school_id_enrollment_id_fkey" FOREIGN KEY ("school_id", "enrollment_id") REFERENCES "academic_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_report_cards" ADD CONSTRAINT "academic_report_cards_school_id_issued_by_id_fkey" FOREIGN KEY ("school_id", "issued_by_id") REFERENCES "users"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_report_card_cohorts" ADD CONSTRAINT "academic_report_card_cohorts_school_id_term_id_fkey" FOREIGN KEY ("school_id", "term_id") REFERENCES "academic_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_report_card_cohorts" ADD CONSTRAINT "academic_report_card_cohorts_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "academic_classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_report_card_batches" ADD CONSTRAINT "academic_report_card_batches_school_id_term_id_fkey" FOREIGN KEY ("school_id", "term_id") REFERENCES "academic_terms"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_report_card_batches" ADD CONSTRAINT "academic_report_card_batches_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "academic_classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public.academic_report_card_settings ADD CHECK (jsonb_typeof(definition) = 'object');
ALTER TABLE public.academic_report_cards ADD CHECK (version > 0 AND jsonb_typeof(snapshot) = 'object');
ALTER TABLE public.academic_report_card_cohorts
    ALTER COLUMN enrollment_ids SET NOT NULL,
    ADD CHECK (cardinality(enrollment_ids) > 0);
ALTER TABLE public.academic_report_card_batches ADD CHECK (
    jsonb_typeof(cards) = 'array' AND jsonb_array_length(cards) > 0
);

DO $report_cards$
DECLARE
    table_name text;
BEGIN
    FOREACH table_name IN ARRAY ARRAY[
        'academic_report_card_settings', 'academic_report_card_comments', 'academic_report_cards',
        'academic_report_card_cohorts', 'academic_report_card_batches'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', table_name);
        EXECUTE format(
            'CREATE POLICY tenant_access ON public.%I TO silica_tenant_runtime
             USING (school_id = public.current_silica_tenant_id())
             WITH CHECK (school_id = public.current_silica_tenant_id())',
            table_name
        );
        EXECUTE format('GRANT SELECT, INSERT ON public.%I TO silica_tenant_runtime', table_name);
    END LOOP;
END;
$report_cards$;

GRANT UPDATE ON public.academic_report_card_settings, public.academic_report_card_comments TO silica_tenant_runtime;

COMMIT;
