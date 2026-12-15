BEGIN;

ALTER TABLE public.academic_report_card_notifications ADD COLUMN cancelled_at TIMESTAMPTZ(3);
GRANT UPDATE (cancelled_at) ON public.academic_report_card_notifications TO silica_tenant_runtime;

CREATE TABLE public.academic_saved_result_filters (
    school_id UUID NOT NULL,
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    name VARCHAR(80) NOT NULL,
    filters JSONB NOT NULL CHECK (jsonb_typeof(filters) = 'object'),
    CONSTRAINT academic_saved_result_filters_pkey PRIMARY KEY (school_id, id),
    CONSTRAINT academic_saved_result_filters_school_id_user_id_fkey FOREIGN KEY (school_id, user_id)
        REFERENCES public.users (school_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX academic_saved_result_filters_school_id_user_id_name_key
    ON public.academic_saved_result_filters (school_id, user_id, name);
ALTER TABLE public.academic_saved_result_filters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_saved_result_filters FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_access ON public.academic_saved_result_filters TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id()) WITH CHECK (school_id = public.current_silica_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.academic_saved_result_filters TO silica_tenant_runtime;

COMMIT;
