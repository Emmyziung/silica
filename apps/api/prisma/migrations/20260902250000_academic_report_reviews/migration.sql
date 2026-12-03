BEGIN;

CREATE TYPE public.academic_report_review_status AS ENUM ('SENT', 'APPROVED', 'REJECTED');

CREATE TABLE public.academic_report_reviews (
    school_id UUID NOT NULL,
    enrollment_id UUID NOT NULL,
    status public.academic_report_review_status NOT NULL,
    snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'array'),
    sent_at TIMESTAMPTZ(3),
    sent_by_id UUID,
    decided_at TIMESTAMPTZ(3),
    decided_by_id UUID,
    rejection_reason VARCHAR(500),
    returned_offering_ids UUID[] NOT NULL DEFAULT '{}',
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    CONSTRAINT academic_report_reviews_pkey PRIMARY KEY (school_id, enrollment_id),
    CONSTRAINT academic_report_reviews_school_id_enrollment_id_fkey
        FOREIGN KEY (school_id, enrollment_id) REFERENCES public.academic_enrollments (school_id, id)
        ON DELETE RESTRICT,
    FOREIGN KEY (school_id, sent_by_id) REFERENCES public.users (school_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (school_id, decided_by_id) REFERENCES public.users (school_id, id) ON DELETE RESTRICT,
    CHECK ((sent_at IS NULL) = (sent_by_id IS NULL)),
    CHECK ((decided_at IS NULL) = (decided_by_id IS NULL)),
    CHECK ((status = 'SENT') = (decided_at IS NULL)),
    CHECK (status <> 'SENT' OR sent_at IS NOT NULL),
    CHECK (
        (status = 'REJECTED' AND rejection_reason IS NOT NULL AND cardinality(returned_offering_ids) > 0)
        OR (status <> 'REJECTED' AND rejection_reason IS NULL AND cardinality(returned_offering_ids) = 0)
    )
);

ALTER TABLE public.academic_report_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.academic_report_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY academic_report_reviews_tenant ON public.academic_report_reviews
    TO silica_tenant_runtime
    USING (school_id = public.current_silica_tenant_id())
    WITH CHECK (school_id = public.current_silica_tenant_id());
GRANT SELECT, INSERT, UPDATE ON public.academic_report_reviews TO silica_tenant_runtime;

COMMIT;
