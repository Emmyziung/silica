GRANT SELECT (name, status, starts_on, ends_on) ON public.academic_terms TO silica_management_runtime;

CREATE POLICY platform_credit_activation_counts ON public.academic_credit_activations
    FOR SELECT TO silica_management_runtime USING (school_id = public.current_silica_tenant_id());
GRANT SELECT (school_id, term_id, used_at) ON public.academic_credit_activations TO silica_management_runtime;
