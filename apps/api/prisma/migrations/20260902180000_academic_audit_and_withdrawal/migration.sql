BEGIN;

-- CreateEnum
CREATE TYPE "academic_enrollment_end_reason" AS ENUM ('TRANSFER', 'WITHDRAWAL');

-- AlterTable
ALTER TABLE "academic_students" ADD COLUMN     "archived_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "academic_enrollments" ADD COLUMN     "end_reason" "academic_enrollment_end_reason";

-- AlterTable
ALTER TABLE "security_events" ADD COLUMN     "entity_id" UUID,
ADD COLUMN     "entity_type" VARCHAR(32);

-- CreateTable
CREATE TABLE "academic_audit_details" (
    "school_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "details" JSONB NOT NULL,

    CONSTRAINT "academic_audit_details_pkey" PRIMARY KEY ("school_id","event_id")
);

-- CreateIndex
CREATE INDEX "security_events_school_id_entity_id_created_at_idx" ON "security_events"("school_id", "entity_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "security_events_school_id_id_key" ON "security_events"("school_id", "id");

-- AddForeignKey
ALTER TABLE "academic_audit_details" ADD CONSTRAINT "academic_audit_details_school_id_event_id_fkey" FOREIGN KEY ("school_id", "event_id") REFERENCES "security_events"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public.academic_enrollments ADD CONSTRAINT academic_enrollment_end_reason_check
    CHECK (end_reason IS NULL OR ended_at IS NOT NULL);
ALTER TABLE public.security_events ADD CONSTRAINT security_event_academic_entity_check
    CHECK ((entity_id IS NULL AND entity_type IS NULL)
        OR (entity_id IS NOT NULL AND entity_type IS NOT NULL AND school_id IS NOT NULL
            AND actor_user_id IS NOT NULL AND event_type LIKE 'academic.%'));
ALTER TABLE public.academic_audit_details ADD CONSTRAINT academic_audit_detail_object_check
    CHECK (jsonb_typeof(details) = 'object');

ALTER TABLE public.academic_audit_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_audit_details FORCE ROW LEVEL SECURITY;

CREATE POLICY academic_audit_append ON public.academic_audit_details
    FOR INSERT TO silica_tenant_runtime, silica_management_runtime
    WITH CHECK (school_id = public.current_silica_tenant_id());
CREATE POLICY academic_audit_investigation ON public.academic_audit_details
    FOR SELECT TO silica_management_runtime
    USING (school_id = public.current_silica_tenant_id());

GRANT INSERT ON public.academic_audit_details TO silica_tenant_runtime;
GRANT SELECT, INSERT ON public.academic_audit_details TO silica_management_runtime;

COMMIT;
