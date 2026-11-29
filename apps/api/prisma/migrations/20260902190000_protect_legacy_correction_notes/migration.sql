BEGIN;

-- Let the table owner relocate legacy notes while keeping tenant policies active.
ALTER TABLE public.security_events NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.academic_audit_details NO FORCE ROW LEVEL SECURITY;

WITH legacy AS (
    SELECT school_id, id, metadata
    FROM public.security_events
    WHERE school_id IS NOT NULL
        AND entity_type IS NULL
        AND event_type = 'academic.result_correction_requested'
        AND jsonb_typeof(metadata) = 'object'
        AND metadata ? 'reason'
), protected AS (
    INSERT INTO public.academic_audit_details (school_id, event_id, details)
    SELECT school_id, id, metadata FROM legacy
    RETURNING school_id, event_id
)
UPDATE public.security_events AS event
SET metadata = event.metadata - 'reason'
FROM protected
WHERE event.school_id = protected.school_id AND event.id = protected.event_id;

ALTER TABLE public.academic_audit_details FORCE ROW LEVEL SECURITY;
ALTER TABLE public.security_events FORCE ROW LEVEL SECURITY;

COMMIT;
