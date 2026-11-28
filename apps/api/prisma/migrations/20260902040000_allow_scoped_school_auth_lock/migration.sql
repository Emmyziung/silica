-- Tenant authentication must coordinate with school status changes. Permit a
-- shared lock on the resolved school without granting UPDATE on the table.
CREATE FUNCTION public.lock_silica_school_status(target_school_id uuid)
RETURNS public.school_status
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
    SELECT school.status
    FROM public.schools AS school
    WHERE school.id = target_school_id
      AND (
          school.id = public.current_silica_tenant_id()
          OR pg_catalog.pg_has_role(session_user, 'silica_management_runtime', 'USAGE')
      )
    FOR SHARE OF school
$$;

REVOKE ALL ON FUNCTION public.lock_silica_school_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_silica_school_status(uuid)
    TO silica_tenant_runtime, silica_management_runtime;
