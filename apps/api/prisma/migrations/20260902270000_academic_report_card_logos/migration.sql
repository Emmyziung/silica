BEGIN;

CREATE TABLE public.academic_report_card_logos (
    school_id UUID NOT NULL REFERENCES public.schools (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    digest VARCHAR(64) NOT NULL,
    png BYTEA NOT NULL CHECK (octet_length(png) BETWEEN 1 AND 524288),
    CONSTRAINT academic_report_card_logos_pkey PRIMARY KEY (school_id, id)
);
CREATE UNIQUE INDEX academic_report_card_logos_school_id_digest_key
    ON public.academic_report_card_logos (school_id, digest);

ALTER TABLE public.academic_report_card_settings ADD COLUMN logo_id UUID;
ALTER TABLE public.academic_report_card_settings
    ADD CONSTRAINT academic_report_card_settings_school_id_logo_id_fkey
    FOREIGN KEY (school_id, logo_id) REFERENCES public.academic_report_card_logos (school_id, id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE public.academic_report_card_logos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_report_card_logos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_access ON public.academic_report_card_logos TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());
GRANT SELECT, INSERT ON public.academic_report_card_logos TO silica_tenant_runtime;

COMMIT;
