BEGIN;

-- Previous grants and allocations already belong to the school balance.
ALTER TABLE public.academic_credit_grants ALTER COLUMN term_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.check_academic_credit_activation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at THEN
            RAISE EXCEPTION 'A used academic credit is final' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('silica:academic-credit:' || NEW.school_id::text, 0));
    IF (SELECT count(*) FROM public.academic_credit_activations WHERE school_id = NEW.school_id)
        >= (SELECT coalesce(sum(quantity), 0) FROM public.academic_credit_grants WHERE school_id = NEW.school_id) THEN
        RAISE EXCEPTION 'No academic credit is available' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

COMMIT;
