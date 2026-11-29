BEGIN;

CREATE FUNCTION public.require_published_offering_schemes() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.academic_assessment_schemes
        WHERE school_id = NEW.school_id AND id = NEW.assessment_scheme_id AND published_at IS NOT NULL)
       OR NOT EXISTS (SELECT 1 FROM public.academic_grading_schemes
        WHERE school_id = NEW.school_id AND id = NEW.grading_scheme_id AND published_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Offering rules must reference published schemes in their own school' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER academic_offering_requires_published_schemes BEFORE INSERT ON public.academic_offering_grading
    FOR EACH ROW EXECUTE FUNCTION public.require_published_offering_schemes();

CREATE FUNCTION public.require_spent_result_credit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.academic_credit_activations
        WHERE school_id = NEW.school_id AND term_id = NEW.term_id AND student_id = NEW.student_id AND used_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Creating an academic result requires a spent credit in the same school and term' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER academic_result_requires_spent_credit BEFORE INSERT ON public.academic_results
    FOR EACH ROW EXECUTE FUNCTION public.require_spent_result_credit();

CREATE FUNCTION public.require_approved_publication_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.academic_results result
        WHERE result.school_id = NEW.school_id AND result.id = NEW.result_id AND result.status = 'APPROVED'
          AND result.revision = NEW.result_revision - 1
          AND ROW(result.scores, result.total_hundredths, result.grade, result.passed)
            IS NOT DISTINCT FROM ROW(NEW.scores, NEW.total_hundredths, NEW.grade, NEW.passed)
    ) OR NEW.version <> (
        SELECT coalesce(max(version), 0) + 1 FROM public.academic_result_publications
        WHERE school_id = NEW.school_id AND result_id = NEW.result_id
    ) THEN
        RAISE EXCEPTION 'Publication must match the approved result and next version' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER academic_publication_matches_approved_result BEFORE INSERT ON public.academic_result_publications
    FOR EACH ROW EXECUTE FUNCTION public.require_approved_publication_snapshot();

COMMIT;
